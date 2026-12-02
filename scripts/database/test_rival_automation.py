"""Invented roster, source and hosting; SQL/HTTP only on a local disposable database."""
import contextlib
import copy
from datetime import datetime,timezone
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
from unittest import mock

import rival_automation as auto
import test_rival_context as fixtures
import publish_sql as sender
from probe_rival_roster import shape
from ranking_package import canonical,digest,build_package
from rival_context import package,load,validate,COLUMNS as CONTEXT_COLUMNS
from import_ranking import sql,import_package
from test_import_ranking import fixture as national_fixture
ROOT=Path(__file__).resolve().parents[2];SITE=ROOT/'ranking-smash-ultimate'
NOW=datetime(2026,10,14,tzinfo=timezone.utc)


def source_player(pid):return dict(id=pid,gamerTag='Inventado '+str(pid),user=dict(slug='user/test'+str(pid),location=dict(country='El Salvador')))

def history(pid):
    d,_=fixtures.sample();m=copy.deepcopy(d['sets']['7777']);delta=pid-9;eid=777+delta;sid=7777+delta
    m['id']=sid;m['event'].update(id=eid,slug=f'tournament/test77/event/singles{eid}')
    m['winnerId']=eid*10+2;m['slots'][0]['entrant']['id']=eid*10+1;m['slots'][1]['entrant'].update(id=eid*10+2,participants=[dict(player=source_player(pid))])
    for i,g in enumerate(m['games'],1):
        g.update(id=sid*10+i,winnerId=m['winnerId'])
        for pick,en in zip(g['selections'],(eid*10+1,eid*10+2)):pick['entrant']['id']=en
    return m


class Source:
    def __init__(self,ids=(),pages=1):self.ids=list(ids);self.calls=0;self.history_ids=[];self.pages=pages
    def query(self,q,v):
        self.calls+=1
        if q==auto.EVENT_ROSTER:
            nodes=[dict(participants=[dict(player=source_player(pid))]) for pid in self.ids]
            return dict(event=dict(id=1687524,name='Ultimate Singles',slug='tournament/legends7/event/ultimate-singles',type=1,numEntrants=len(nodes) or None,startAt=1792857600,isOnline=False,videogame=dict(id=1386,name='Ultimate'),
                tournament=dict(id=942547,name='LEGENDS7',slug='tournament/legends7',countryCode='SV',timezone='America/El_Salvador'),
                entrants=dict(pageInfo=dict(total=len(nodes),totalPages=1 if nodes else 0),nodes=nodes)))
        self.history_ids.append(int(v['id']))
        return dict(player=dict(sets=dict(pageInfo=dict(total=self.pages,totalPages=self.pages),nodes=[history(int(v['id']))])) )


class DenseSource(Source):
    """Worst-case bounded batch: 28 pages, five sets/page, ten games/set."""
    def query(self,q,v):
        response=super().query(q,v)
        if q==auto.EVENT_ROSTER:return response
        rows=[]
        for j in range(5):
            m=history(int(v['id']));m['id']=900000+int(v['id'])*100000+(v['page']-1)*5+j
            model=m['games'][0];m['games']=[]
            for i in range(1,11):
                game=copy.deepcopy(model);game.update(id=m['id']*10+i,orderNum=i);m['games'].append(game)
            rows.append(m)
        response['player']['sets']['nodes']=rows;return response


class PagedSource(Source):
    """Record page coordinates; vary invented history length per root."""
    def __init__(self,ids=(),page_counts=None):
        super().__init__(ids);self.page_counts=page_counts or {};self.history_pages=[]
    def query(self,q,v):
        result=super().query(q,v)
        if q!=auto.EVENT_ROSTER:
            self.history_pages.append((str(v['id']),v['page']))
            pages=self.page_counts.get(str(v['id']),1000)
            result['player']['sets']['pageInfo']=dict(total=pages,totalPages=pages)
        return result


class UnlinkedSource(PagedSource):
    def query(self,q,v):
        result=super().query(q,v)
        if q!=auto.EVENT_ROSTER and str(v['id'])=='9' and v['page']==1:
            # Observed shape: two entrants, two real players, winner present,
            # but neither is the root whose history the API was asked for.
            result['player']['sets']['nodes']=[history(pid) for pid in range(20,25)]
        return result


class FairHistory(unittest.TestCase):
    def state(self,ids):
        # <= 40 invented entrants, one real-sized roster page, no API/network.
        return auto.merge_state(auto.event_roster(Source(ids),1687524),None,[])
    def capture(self,client,state,**kwargs):return auto.capture_batch(client,state,**kwargs)
    def test_many_short_histories_get_data_before_one_long_history_uses_the_budget(self):
        state=self.state(range(9,37));before=copy.deepcopy(state)
        c=PagedSource(page_counts={str(pid):1 for pid in range(10,37)})
        data,after=self.capture(c,state)
        self.assertEqual(state,before) # Caller checkpoint remains untouched until confirmation.
        self.assertEqual(c.calls,28);self.assertEqual(data['audit']['playersQueried'],28)
        self.assertEqual(sum(v['complete'] for v in after['coverage'].values()),27)
        self.assertEqual(after['coverage']['9']['nextPage'],2)
        self.assertEqual(len(set(c.history_pages)),28)
        # The prior drain-one-root policy spent these same 28 attempts on root 9,
        # leaving all 27 one-page histories unstarted and none complete.
        self.assertEqual(sum(v['nextPage']==1 for v in after['coverage'].values()),0)
    def test_canonical_order_and_legacy_partial_resume_without_repeating_confirmed_pages(self):
        state=self.state(range(9,37));state['coverage']['9']=dict(nextPage=201,totalPages=1000,complete=False)
        state=json.loads(canonical(state));before=copy.deepcopy(state)
        a=PagedSource();data,saved=self.capture(a,state)
        b=PagedSource();_,same=self.capture(b,dict(state,coverage=dict(reversed(list(state['coverage'].items())))))
        self.assertEqual(a.history_pages,b.history_pages);self.assertEqual(saved['coverage'],same['coverage'])
        self.assertEqual(state,before);self.assertEqual(data['audit']['requests'],28)
        self.assertEqual(saved['coverage']['9']['nextPage'],208) # Seven reserved turns.
        self.assertEqual(len({pid for pid,_ in a.history_pages if pid!='9'}),21)
        self.assertTrue(all(page>=201 for pid,page in a.history_pages if pid=='9'))
        # Simulate a committed checkpoint: pages are cleared and keys canonicalized.
        saved['pages']={};saved=json.loads(canonical(saved))
        resumed=auto.merge_state(saved['roster'],saved,[9])
        c=PagedSource();_,last=self.capture(c,resumed)
        self.assertFalse(set(a.history_pages)&set(c.history_pages))
        self.assertGreater(last['coverage']['9']['nextPage'],saved['coverage']['9']['nextPage'])
        self.assertTrue(all(v['nextPage']>1 for v in last['coverage'].values()))
    def test_new_registrants_do_not_reset_existing_roots_or_stop_long_partial(self):
        state=self.state([9]);state['coverage']['9']=dict(nextPage=401,totalPages=1000,complete=False)
        seen=set()
        for ids in (range(9,37),range(9,41)):
            roster=auto.event_roster(Source(ids),1687524)
            state=auto.merge_state(roster,json.loads(canonical(state)),[9])
            old=state['coverage']['9']['nextPage'];c=PagedSource()
            _,state=self.capture(c,state)
            self.assertGreater(state['coverage']['9']['nextPage'],old)
            self.assertFalse(seen & set(c.history_pages));seen.update(c.history_pages)
            state['pages']={}
    def test_reserved_partial_turns_rotate_and_skip_a_root_completed_in_catchup(self):
        state=self.state(range(9,37))
        for pid,page in (('9',101),('10',81),('11',61)):
            state['coverage'][pid]=dict(nextPage=page,totalPages=1000,complete=False)
        c=PagedSource();_,_=self.capture(c,state)
        self.assertEqual([pid for pid,_ in c.history_pages[3::4]][:3],['9','10','11'])
        state=self.state([9,10]);state['coverage']['9']=dict(nextPage=2,totalPages=2,complete=False)
        c=PagedSource(page_counts={'9':2,'10':4});_,last=self.capture(c,state)
        self.assertTrue(all(v['complete'] for v in last['coverage'].values()))
        self.assertEqual(c.history_pages.count(('9',2)),1);self.assertEqual(c.calls,5)
    def test_completed_known_and_empty_targets_make_no_history_queries(self):
        state=self.state([9]);state['coverage']['9']=dict(nextPage=2,totalPages=1,complete=True)
        for value in (state,dict(state,coverage={}),auto.merge_state(state['roster'],None,[9])):
            c=PagedSource();data,_=self.capture(c,value)
            self.assertEqual(c.calls,0);self.assertEqual(data['audit']['requests'],0)
    def test_retries_and_time_budget_apply_to_all_roots_not_each_player(self):
        class Retries(PagedSource):
            def query(self,q,v):
                if not self.calls:self.calls+=2 # Two failed HTTP attempts, then success.
                return super().query(q,v)
        c=Retries();data,_=self.capture(c,self.state(range(9,37)))
        self.assertEqual(c.calls,28);self.assertEqual(len(c.history_pages),26)
        self.assertEqual(data['audit']['requests'],28)
        class LateRetries(PagedSource):
            def query(self,q,v):
                if self.calls==27:self.calls+=2
                return super().query(q,v)
        c=LateRetries();data,_=self.capture(c,self.state(range(9,37)))
        self.assertEqual(c.calls,30);self.assertEqual(len(c.history_pages),28)
        self.assertEqual(data['audit']['requests'],30)
        class Tick:
            value=0
            def __call__(self):return self.value
        clock=Tick()
        class Slow(PagedSource):
            def query(self,q,v):
                result=super().query(q,v);clock.value+=30;return result
        c=Slow();data,_=self.capture(c,self.state(range(9,37)),clock=clock)
        self.assertEqual(c.calls,4);self.assertEqual(data['audit']['seconds'],120)
    def test_failed_or_overlong_page_does_not_mutate_callers_checkpoint(self):
        state=self.state(range(9,37));before=copy.deepcopy(state)
        class Broken(PagedSource):
            def query(self,q,v):
                if self.calls==4:raise auto.APIError('Invented failure')
                return super().query(q,v)
        with self.assertRaises(auto.APIError):self.capture(Broken(),state)
        self.assertEqual(state,before)
        class Tick:
            value=0
            def __call__(self):return self.value
        clock=Tick()
        class TooSlow(PagedSource):
            def query(self,q,v):
                result=super().query(q,v);clock.value+=121;return result
        with self.assertRaises(auto.APIError):self.capture(TooSlow(),state,clock=clock)
        self.assertEqual(state,before)
    def test_unlinked_completed_sets_are_counted_without_forging_a_player_relation(self):
        state=self.state([9]);before=copy.deepcopy(state)
        c=UnlinkedSource(page_counts={'9':2});data,last=self.capture(c,state)
        self.assertEqual(c.history_pages,[('9',1),('9',2)])
        self.assertEqual(data['audit']['unlinkedSetsSkipped'],5)
        self.assertEqual(set(data['sets']),{str(history(9)['id'])})
        self.assertEqual(last['coverage']['9'],dict(nextPage=3,totalPages=2,complete=True))
        self.assertEqual(last['pages']['9:1']['sets'],[]);self.assertEqual(state,before)
    def test_legacy_cached_unlinked_rows_are_filtered_without_another_request(self):
        state=self.state([9]);state['coverage']['9']=dict(nextPage=2,totalPages=1,complete=True)
        state['pages']={'9:1':dict(totalPages=1,sets=[history(20),history(9)])};before=copy.deepcopy(state)
        c=PagedSource();data,last=self.capture(c,state)
        self.assertEqual(c.calls,0);self.assertEqual(data['audit']['unlinkedSetsSkipped'],1)
        self.assertEqual(set(data['sets']),{str(history(9)['id'])})
        self.assertEqual(len(last['pages']['9:1']['sets']),1);self.assertEqual(state,before)
    def test_a_different_captured_root_does_not_prove_the_requested_roots_history(self):
        state=self.state([9,20]);c=UnlinkedSource(page_counts={'9':1,'20':1})
        data,_=self.capture(c,state)
        self.assertEqual(data['audit']['unlinkedSetsSkipped'],5)
        self.assertEqual(set(data['sets']),{str(history(20)['id'])})
        self.assertEqual(c.history_pages,[('9',1),('20',1)])


def quiet_run(*args,**kwargs):
    with contextlib.redirect_stdout(io.StringIO()) as out:result=auto.run(*args,**kwargs)
    return result,out.getvalue()


class Metrics(unittest.TestCase):
    class Clock:
        value=0.0
        def __call__(self):return self.value
        def advance(self,seconds):self.value+=seconds

    class Host:
        """Confirmation model; real signed queue/SQL assertions remain in SqlTests."""
        def __init__(self,*,clock=None,fail_delivery=None):
            self.clock=clock;self.fail_delivery=fail_delivery;self.checkpoint=None
            self.known=set();self.envelopes=[];self.last=dict(newRosterPlayers=0);self.wait_seconds=0.0
        def inventory(self,roster):
            if self.clock:self.clock.advance(3)
            return dict(knownIds=sorted(self.known),checkpoint=copy.deepcopy(self.checkpoint),
                        revision='a'*64 if self.checkpoint else None,lastResult=self.last)
        def deliver(self,envelope):
            self.envelopes.append(copy.deepcopy(envelope))
            if self.clock:self.clock.advance(15);self.wait_seconds+=10
            if len(self.envelopes)==self.fail_delivery:raise sender.SyncStopped('analysis_unrelated_set')
            roots=set(envelope['package']['content']['rootPlayerIds'])
            self.last=dict(newRosterPlayers=len(roots-self.known));self.known.update(roots)
            self.checkpoint=copy.deepcopy(envelope['checkpoint'])

    def test_page_metrics_distinguish_filtered_empty_pages_and_duplicate_sets_without_changing_package(self):
        roster=auto.event_roster(Source([9]),1687524);state=auto.merge_state(roster,None,[]);before=copy.deepcopy(state)
        class Mixed(Source):
            def query(self,q,v):
                data=super().query(q,v);valid=history(9)
                old=copy.deepcopy(valid);old['event']['startAt']=1
                other=copy.deepcopy(valid);other['event']['videogame']['id']=1
                rows={1:[valid,copy.deepcopy(valid),old,other,history(20)],2:[],3:[valid]}
                data['player']['sets']['nodes']=rows[v['page']];return data
        client=Mixed(pages=3);data,saved=auto.capture_batch(client,state)
        self.assertEqual(data['captureMetrics'],dict(pagesFetched=3,sourceSetsSeen=6,pagesWithoutSeasonSets=1))
        self.assertEqual(len(data['sets']),1);self.assertEqual(data['audit']['unlinkedSetsSkipped'],1)
        self.assertEqual(state,before);self.assertNotIn('captureMetrics',saved)
        full=package(data);without=copy.deepcopy(data);without.pop('captureMetrics')
        self.assertEqual(full,package(without));self.assertNotIn('captureMetrics',canonical(full))

    def test_confirmed_metrics_timings_and_distinct_players_are_local_observations(self):
        clock=self.Clock()
        class TimedSource(Source):
            def query(self,q,v):
                data=super().query(q,v);clock.advance(1 if q==auto.EVENT_ROSTER else 2);return data
        host=self.Host(clock=clock);client=TimedSource([9])
        report,log=quiet_run(client,host,1687524,now=NOW,clock=clock)
        m=report['metrics']
        self.assertEqual((m['batchesConfirmed'],m['playersAdvanced'],m['historiesCompleted'],m['pagesConfirmed']),(1,1,1,1))
        self.assertEqual((m['sourceSetsSeen'],m['seasonSetsInConfirmedBatches'],m['captureAttempts']),(1,1,1))
        self.assertEqual((m['competitiveSetsInConfirmedBatches'],m['gamesInConfirmedBatches']),(1,2))
        self.assertEqual([m[k] for k in auto.TIMINGS],[1,6,2,0,15,0,10])
        self.assertEqual(report['seconds'],24);self.assertEqual(report['queries'],2)
        self.assertNotIn('Inventado',log)
        envelope=host.envelopes[0]
        self.assertNotIn('metrics',envelope);self.assertNotIn('captureMetrics',canonical(envelope))

    def test_pages_are_not_attempts_and_sets_are_not_new_sql_rows(self):
        class Retries(Source):
            def query(self,q,v):
                if q!=auto.EVENT_ROSTER:self.calls+=2
                return super().query(q,v)
        report,_=quiet_run(Retries([9],pages=2),self.Host(),1687524,now=NOW)
        m=report['metrics']
        self.assertEqual(m['captureAttempts'],6);self.assertEqual(m['pagesConfirmed'],2)
        self.assertEqual(m['sourceSetsSeen'],2);self.assertEqual(m['seasonSetsInConfirmedBatches'],1)

    def test_two_batches_count_each_player_once_and_no_work_needs_no_capture(self):
        report,_=quiet_run(PagedSource(range(9,44)),self.Host(),1687524,now=NOW)
        self.assertEqual(report['metrics']['batchesConfirmed'],2)
        self.assertEqual(report['metrics']['pagesConfirmed'],56)
        self.assertEqual(report['metrics']['playersAdvanced'],35)
        self.assertEqual(report['metrics']['historiesCompleted'],0)
        host=self.Host();source=Source([9])
        quiet_run(source,host,1687524,now=NOW)
        repeated,_=quiet_run(Source([9]),host,1687524,now=NOW)
        self.assertEqual(repeated['status'],'already_imported')
        self.assertTrue(all(repeated['metrics'][k]==0 for k in auto.COUNTERS))
        for kwargs in (dict(now=auto.UNTIL),dict(now=NOW)):
            hidden,_=quiet_run(Source(),mock.Mock(),1687524,**kwargs)
            self.assertTrue(all(hidden['metrics'][k]==0 for k in auto.COUNTERS))

    def test_unconfirmed_batch_never_credits_progress_and_confirmed_first_batch_survives_failure(self):
        for failing in (1,2):
            host=self.Host(fail_delivery=failing);c=PagedSource([9],page_counts={'9':60})
            with contextlib.redirect_stdout(io.StringIO()) as output,self.assertRaises(sender.SyncStopped):
                auto.run(c,host,1687524,now=NOW)
            m=json.loads(output.getvalue())['metrics']
            self.assertEqual(m['batchesConfirmed'],failing-1);self.assertEqual(m['pagesConfirmed'],28*(failing-1))
            self.assertEqual(m['historiesCompleted'],0);self.assertEqual(m['playersAdvanced'],failing-1)
            self.assertEqual(m['captureAttempts'],28*failing)
            if failing==2:
                self.assertEqual(host.checkpoint['coverage']['9']['nextPage'],29)
                host.fail_delivery=None;resumed=PagedSource([9],page_counts={'9':60})
                result,_=quiet_run(resumed,host,1687524,now=NOW)
                self.assertEqual(resumed.history_pages[0],('9',29))
                self.assertEqual(result['metrics']['pagesConfirmed'],32)
                self.assertEqual(result['metrics']['playersAdvanced'],1)
                self.assertEqual(result['metrics']['historiesCompleted'],1)

    def test_failed_capture_exposes_only_attempt_time_without_partial_progress_or_source_error(self):
        class Broken(Source):
            def query(self,q,v):
                if self.history_ids:self.calls+=1;raise auto.APIError('PRIVATE PROVIDER BODY')
                return super().query(q,v)
        host=self.Host()
        with contextlib.redirect_stdout(io.StringIO()) as output,self.assertRaises(auto.APIError):
            auto.run(Broken([9],pages=60),host,1687524,now=NOW)
        report=json.loads(output.getvalue());self.assertEqual(report['status'],'failed')
        self.assertEqual(report['metrics']['captureAttempts'],2)
        self.assertEqual(report['metrics']['pagesConfirmed'],0);self.assertEqual(host.envelopes,[])
        self.assertNotIn('PRIVATE',output.getvalue())

    def test_lost_confirming_inventory_does_not_claim_progress_or_repeat_a_committed_page(self):
        class LostInventory(self.Host):
            inventories=0
            def inventory(self,roster):
                self.inventories+=1
                if self.inventories==2:raise sender.SyncStopped('inventory_unavailable')
                return super().inventory(roster)
        host=LostInventory()
        with contextlib.redirect_stdout(io.StringIO()) as out,self.assertRaises(sender.SyncStopped):
            auto.run(Source([9]),host,1687524,now=NOW)
        report=json.loads(out.getvalue())
        self.assertEqual(report['metrics']['pagesConfirmed'],0)
        self.assertTrue(host.checkpoint['coverage']['9']['complete'])
        client=Source([9]);resumed,_=quiet_run(client,host,1687524,now=NOW)
        self.assertEqual(resumed['status'],'already_imported');self.assertEqual(client.history_ids,[])

    def test_wait_seconds_include_polling_and_preserve_timeout_and_failure_behavior(self):
        clock=self.Clock();host=auto.Hosting('private-test-key',clock=clock,pause=clock.advance)
        with mock.patch.object(auto,'request',side_effect=[dict(status='running'),dict(status='succeeded')]) as request:
            host.wait(1687524,'a'*64,dict(status='queued'))
        self.assertEqual(host.wait_seconds,30);self.assertEqual(request.call_count,2)
        with mock.patch.object(auto,'request',return_value=dict(status='failed',reason='analysis_unrelated_set')):
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_unrelated_set'):
                host.wait(1687524,'a'*64,dict(status='queued'))
        self.assertEqual(host.wait_seconds,45)
        with mock.patch.object(auto,'request',return_value=dict(status='queued')) as request:
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_import_pending'):
                host.wait(1687524,'a'*64,dict(status='queued'))
        self.assertEqual(host.wait_seconds,645);self.assertEqual(request.call_count,40)

    def test_summary_allowlist_private_values_and_markdown_meanings(self):
        report,_=quiet_run(Source([9]),self.Host(),1687524,now=NOW)
        report.update(checkpoint={'secret':'NEVER SHOW'},token='NEVER SHOW')
        report['metrics'].update(playerIds=['NEVER SHOW'],raw='NEVER SHOW',captureSeconds=float('nan'))
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'summary.md'
            with mock.patch.dict(os.environ,dict(GITHUB_STEP_SUMMARY=str(path))),contextlib.redirect_stdout(io.StringIO()) as out:
                auto.emit_summary(report)
            rendered=path.read_text();body=out.getvalue()
        self.assertNotIn('NEVER SHOW',body+rendered);self.assertNotIn('Inventado',body+rendered)
        self.assertNotIn('playerIds',body);self.assertNotIn('checkpoint',body)
        self.assertIsNone(json.loads(body)['metrics']['captureSeconds'])
        self.assertIn('pueden existir ya en SQL',rendered);self.assertIn('no mide el tiempo SQL',rendered)
        self.assertIn('Sin estimación de fecha',rendered)


def php(mode,p):
    run=subprocess.run(['php','-d','memory_limit=512M',str(ROOT/'scripts/database/php_rival_bridge.php')],input=json.dumps(dict(mode=mode,raw=canonical(p))),text=True,capture_output=True,timeout=90)
    if run.stderr:raise AssertionError('Unexpected PHP diagnostic')
    return json.loads(run.stdout)


class Contracts(unittest.TestCase):
    def test_real_graphql_parser_accepts_roster_and_rejects_original_missing_brace(self):
        from graphql import parse,GraphQLSyntaxError
        document=parse(auto.EVENT_ROSTER)
        self.assertEqual(document.definitions[0].selection_set.selections[0].name.value,'event')
        with self.assertRaises(GraphQLSyntaxError):parse(auto.EVENT_ROSTER.rstrip()[:-1])
    def test_probe_observed_shapes_and_output_cannot_contain_personal_values(self):
        # First real probe: HTTP 200, errors array, no data (invalid GraphQL operation).
        error=shape(dict(errors=[dict(message='NEVER LOG THIS',extensions={'secret':'PRIVATE'})]))
        self.assertTrue(error['hasGraphQLErrors']);self.assertEqual(error['data'],dict(present=False,type='missing'))
        # Corrected real probe: data/event/tournament/entrants/pageInfo objects,
        # integer counts, nodes empty, errors absent. No production body saved.
        observed=shape(dict(data=Source().query(auto.EVENT_ROSTER,{})))
        for key in ('data','event','tournament','entrants','pageInfo'):self.assertEqual(observed[key]['type'],'object')
        for key in ('total','totalPages'):self.assertEqual(observed[key]['type'],'integer')
        self.assertEqual(observed['nodes']['type'],'array');self.assertTrue(observed['nodesEmpty']);self.assertFalse(observed['hasGraphQLErrors'])
        private=dict(data=Source([9]).query(auto.EVENT_ROSTER,{}),errors=[dict(message='NEVER LOG THIS')])
        output=json.dumps(shape(private));self.assertNotIn('Inventado',output);self.assertNotIn('NEVER LOG THIS',output);self.assertNotIn('gamerTag',output)
        self.assertNotIn('PRIVATE',json.dumps(error))
    def test_hidden_null_missing_and_empty_connections_stop_after_one_query(self):
        missing=object()
        forms=[missing,None,{},dict(nodes=None,pageInfo=None),dict(nodes=[],pageInfo=None),dict(nodes=[]),dict(pageInfo=None),
               dict(nodes=[],pageInfo={}),dict(nodes=[],pageInfo=dict(total=0,totalPages=0)),
               dict(nodes=[],pageInfo=dict(total=32,totalPages=1)),dict(nodes=None,pageInfo=dict(total=32,totalPages=1)),
               dict(nodes=[],pageInfo=dict(total=None,totalPages=None))]
        valid=Source([9]).query(auto.EVENT_ROSTER,{})['event']['entrants']
        forms+=[dict(nodes=valid['nodes'],pageInfo=None),dict(nodes=valid['nodes'],pageInfo=dict(total=None,totalPages=1)),
                dict(nodes=valid['nodes'],pageInfo=dict(total=1,totalPages=None))]
        for form in forms:
            class Hidden(Source):
                def query(self,q,v):
                    data=super().query(q,v)
                    if form is missing:data['event'].pop('entrants')
                    else:data['event']['entrants']=copy.deepcopy(form)
                    return data
            with self.subTest(form=form):
                client=Hidden();host=mock.Mock();report,log=quiet_run(client,host,1687524,now=NOW)
                self.assertEqual(report['status'],'registrations_unavailable');self.assertEqual(client.calls,1)
                self.assertIsNone(report['registered']);self.assertEqual(report['added'],0);self.assertNotIn('Inventado',log)
                host.inventory.assert_not_called();host.deliver.assert_not_called()
    def test_unexpected_shapes_fail_with_specific_safe_reason(self):
        changes=[lambda d:d.update(event=None),lambda d:d['event'].update(tournament=None),
                 lambda d:d['event'].update(entrants=[]),lambda d:d['event']['entrants'].update(pageInfo=[]),
                 lambda d:d['event']['entrants'].update(nodes='unexpected'),
                 lambda d:d['event']['entrants']['pageInfo'].update(total='0'),
                 lambda d:d['event']['entrants']['pageInfo'].update(total=-1),
                 lambda d:d['event']['entrants']['pageInfo'].update(totalPages=True),
                 lambda d:d['event'].update(id=999),lambda d:d['event']['tournament'].update(countryCode='GT')]
        for change in changes:
            class Broken(Source):
                def query(self,q,v):
                    data=super().query(q,v);change(data);return data
            with self.subTest(change=changes.index(change)),contextlib.redirect_stdout(io.StringIO()):
                client=Broken();host=mock.Mock()
                with self.assertRaisesRegex(sender.SyncStopped,'analysis_source_shape_unexpected'):auto.run(client,host,1687524,now=NOW)
                self.assertEqual(client.calls,1);host.inventory.assert_not_called()
    def test_main_hidden_succeeds_and_source_errors_are_specific_without_raw_messages(self):
        class Rejected(Source):
            def query(self,q,v):self.calls+=1;raise auto.APIError('NEVER LOG SOURCE CONTENT')
        class Unexpected(Source):
            def query(self,q,v):self.calls+=1;return []
        for source,code,reason in ((Source(),0,None),(Rejected(),1,'analysis_source_query_failed'),(Unexpected(),1,'analysis_source_shape_unexpected')):
            with mock.patch.dict(os.environ,dict(STARTGG_TOKEN='invented',SMASH_SQL_SYNC_KEY='1'*64,SMASH_RIVAL_EVENT_ID='1687524')),mock.patch.object(auto,'active',return_value=True),mock.patch.object(auto,'Client',return_value=source),mock.patch.object(auto,'Hosting') as host,contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(auto.main(),code)
            lines=[json.loads(line) for line in out.getvalue().splitlines()]
            self.assertEqual(lines[0]['queries'],1);host.return_value.inventory.assert_not_called()
            if reason:self.assertEqual(lines[-1]['reason'],reason);self.assertIn(reason,auto.SAFE_REASONS)
            else:self.assertEqual(lines[0]['status'],'registrations_unavailable')
            self.assertNotIn('NEVER LOG',out.getvalue());self.assertNotIn('analysis_automation_stopped',out.getvalue())
    def test_history_slots_request_only_supported_entrant_field(self):
        from graphql import parse
        from rival_history import HISTORY
        tree=parse(HISTORY)
        def walk(node):
            for child in getattr(getattr(node,'selection_set',None),'selections',()):
                if child.name.value=='slots':
                    # Confirmed by the real API validation error on 17/oct: stats
                    # belongs to standing, not SetSlot; no typed score is consumed here.
                    self.assertEqual([x.name.value for x in child.selection_set.selections],['entrant'])
                walk(child)
        walk(tree.definitions[0])
    def test_history_provider_failure_is_specific_and_never_logs_raw_error(self):
        def fail(*args,**kwargs):raise auto.APIError('PRIVATE PROVIDER ERROR')
        client=Source([9]);host=mock.Mock()
        host.inventory.return_value=dict(knownIds=[],checkpoint=None,revision=None)
        with mock.patch.dict(os.environ,dict(STARTGG_TOKEN='invented',SMASH_SQL_SYNC_KEY='1'*64,SMASH_RIVAL_EVENT_ID='1687524')),mock.patch.object(auto,'active',return_value=True),mock.patch.object(auto,'Client',return_value=client),mock.patch.object(auto,'Hosting',return_value=host),mock.patch.object(auto,'capture_batch',side_effect=fail),contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(auto.main(),1)
        self.assertEqual(json.loads(out.getvalue().splitlines()[-1])['reason'],'analysis_history_source_failed')
        self.assertNotIn('PRIVATE',out.getvalue());host.deliver.assert_not_called()
    def test_hidden_is_one_query_no_hosting_and_no_names_in_log(self):
        client=Source();host=mock.Mock();report,log=quiet_run(client,host,1687524,now=NOW)
        self.assertEqual(client.calls,1);host.inventory.assert_not_called();host.deliver.assert_not_called()
        self.assertEqual(report['status'],'registrations_unavailable');self.assertIsNone(report['registered']);self.assertEqual(report['added'],0)
        self.assertNotIn('Inventado',log)
    def test_expired_is_zero_queries(self):
        client=Source([9]);host=mock.Mock();report,_=quiet_run(client,host,1687524,now=auto.UNTIL)
        self.assertEqual(report['status'],'authorization_expired');self.assertEqual(client.calls,0);host.inventory.assert_not_called()
        self.assertTrue(auto.active(auto.UNTIL-datetime.resolution))
        self.assertTrue(auto.active(datetime(2026,10,28,tzinfo=timezone.utc)))
        self.assertEqual(auto.UNTIL,datetime(2027,1,1,6,tzinfo=timezone.utc))
    def test_renewed_owner_deadline_matches_receiver_and_owner_panel(self):
        import re
        expected=auto.UNTIL.strftime('%Y-%m-%dT%H:%M:%SZ')
        for filename,constant in (('rival-sync-lib.php','RC_UNTIL'),('stats.php','SMASH_STATS_ANALYSIS_UNTIL')):
            source=(SITE/filename).read_text()
            self.assertEqual(re.search(r"const "+constant+r"='([^']+)';",source).group(1),expected)
        code="""require $argv[1];$out=[];
        foreach([[1687524,'2026-10-28T00:00:00Z'],[1687524,'2027-01-01T06:00:00Z'],[999,'2026-10-28T00:00:00Z']] as $case){
          try{rc_policy($case[0],strtotime($case[1]));$out[]='ok';}
          catch(SmashRankingError $e){$out[]=$e->reason;}
        } echo json_encode($out);"""
        result=subprocess.run(['php','-r',code,str(SITE/'ranking-sync-lib.php')],text=True,capture_output=True,timeout=15)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(json.loads(result.stdout),['ok','analysis_authorization_expired','analysis_event_not_authorized'])
        # A completed 2026 checkpoint stays complete: renewal does not reset coverage or season.
        roster=auto.event_roster(Source([9]),1687524)
        checkpoint=auto.merge_state(roster,None,[])
        checkpoint['coverage']['9']=dict(nextPage=3,totalPages=2,complete=True)
        before=copy.deepcopy(checkpoint)
        resumed=auto.merge_state(roster,checkpoint,[9])
        self.assertEqual(resumed['coverage'],before['coverage'])
        self.assertEqual(resumed['seasonYear'],2026)
        self.assertEqual(checkpoint,before)

    def test_different_event_is_not_authorized_and_does_not_query(self):
        client=Source([9]);host=mock.Mock()
        with contextlib.redirect_stdout(io.StringIO()),self.assertRaisesRegex(sender.SyncStopped,'analysis_event_not_authorized'):auto.run(client,host,999,now=NOW)
        self.assertEqual(client.calls,0);host.inventory.assert_not_called()
    def test_bad_configuration_still_has_aggregate_summary(self):
        with mock.patch.dict(os.environ,{'SMASH_RIVAL_EVENT_ID':'invalid'}),contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(auto.main(),1)
        summary=json.loads(out.getvalue().splitlines()[0]);self.assertEqual(summary['status'],'configuration_invalid');self.assertEqual(summary['queries'],0)
    def test_workflow_off_main_only_no_artifacts_sql_ftp_or_unbounded_batches(self):
        text=(ROOT/'.github/workflows/smash-rival-context.yml').read_text()
        for needed in (
            "cron: '37 */2 * * *'",
            'cancel-in-progress: false',
            'timeout-minutes: 30',
            'SMASH_RIVAL_SYNC_ENABLED',
            'refs/heads/main',
            'smash-gt-publication',
            'SMASH_RIVAL_EVENT_ID',
        ):
            self.assertIn(needed, text)
        for blocked in ('secrets.FTP','MYSQL','upload-artifact','actions/cache','--apply','workflow_run'):self.assertNotIn(blocked,text)
        self.assertEqual(auto.MAX_BATCHES,2)
    def test_php_python_same_context_contract_and_hash(self):
        p=package(fixtures.sample()[0]);p['content']['audit']['seconds']=1;p['sha256']=digest(p['content'])
        self.assertTrue(php('validate',p)['ok'])
        for kind in ('winner','slot','character','game_order','season','extra_table','score'):
            v=copy.deepcopy(p);c=v['content'];t=c['entities']
            if kind=='winner':t['games'][0]['winner_entrant_id']=999
            if kind=='slot':t['set_slots'][0]['event_id']=999
            if kind=='character':t['game_selections'][0]['character_id']=999
            if kind=='game_order':t['games'][0]['game_number']=0
            if kind=='season':c['seasonYear']=2025
            if kind=='extra_table':t['rankings']=[]
            if kind=='score':c['gameScores'][0]['entrant2_score']='bad'
            v['sha256']=digest(c)
            with self.subTest(kind=kind):
                with self.assertRaises((ValueError,KeyError)):validate(v)
                self.assertFalse(php('validate',v)['ok'])
    def test_owner_approved_base_entity_inserts(self):
        # Explicit owner approval on 14 Oct; keep the server policy and its test consistent.
        self.assertIn('const RC_ENTITY_INSERTS_AUTHORIZED=true;',(SITE/'rival-sync-lib.php').read_text())
    def test_pending_job_finishes_before_inventory_and_failed_job_stops_before_history(self):
        host=mock.Mock();job=dict(sha256='a'*64,status='queued')
        host.inventory.side_effect=[dict(pendingJob=job),dict(knownIds=[9],checkpoint=None,revision=None)]
        c=Source([9]);report,_=quiet_run(c,host,1687524,now=NOW)
        host.wait.assert_called_once_with(1687524,'a'*64,job)
        self.assertEqual(report['status'],'already_imported');self.assertEqual(c.history_ids,[])
        host.deliver.assert_not_called()
        host=mock.Mock();host.inventory.side_effect=sender.SyncStopped('analysis_failed_job_requires_review')
        c=Source([9])
        with contextlib.redirect_stdout(io.StringIO()),self.assertRaisesRegex(sender.SyncStopped,'analysis_failed_job_requires_review'):
            auto.run(c,host,1687524,now=NOW)
        self.assertEqual(c.history_ids,[]);host.deliver.assert_not_called()
    def test_unrelated_receiver_reason_remains_specific_and_private(self):
        c=Source([9]);host=mock.Mock();host.inventory.return_value=dict(knownIds=[],checkpoint=None,revision=None)
        host.deliver.side_effect=sender.SyncStopped('analysis_unrelated_set')
        with mock.patch.dict(os.environ,dict(STARTGG_TOKEN='invented',SMASH_SQL_SYNC_KEY='1'*64)),mock.patch.object(auto,'active',return_value=True),mock.patch.object(auto,'Client',return_value=c),mock.patch.object(auto,'Hosting',return_value=host),contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(auto.main(),1)
        self.assertEqual(json.loads(out.getvalue().splitlines()[-1])['reason'],'analysis_unrelated_set')
        self.assertNotIn('Inventado',out.getvalue())


@unittest.skipUnless(os.getenv('SMASH_SCHEMA_TEST_DB'),'Disposable SQL service required')
class SqlTests(fixtures.SqlTests):
    def clean(self):
        sql(self.db,"DELETE FROM sync_jobs WHERE kind='player_history'")
        fixtures.SqlTests.clean(self)
    def setUp(self):
        super().setUp();self.temp=tempfile.TemporaryDirectory(prefix='smash-auto-');self.addCleanup(self.temp.cleanup)
        self.folder=Path(self.temp.name).resolve();self.site=self.folder/'site';self.private=self.folder/'private-smash';self.site.mkdir();self.private.mkdir();(self.site/'data').mkdir()
        for filename in ('database.php','ranking-import.php','rival-import.php','rival-sync-lib.php','ranking-sync-lib.php','ranking-sync.php','bracket-store.php','ranking-worker.php','characters.js'):
            shutil.copyfile(SITE/filename,self.site/filename)
        # Only the disposable fixture extends the deadline, keeping these tests usable after October.
        lib=self.site/'rival-sync-lib.php';lib.write_text(lib.read_text().replace("const RC_UNTIL='2027-01-01T06:00:00Z'","const RC_UNTIL='2099-10-26T06:00:00Z'"))
        config=dict(database=dict(host='127.0.0.1',port=int(os.getenv('SMASH_SCHEMA_TEST_PORT','3306')),name=os.environ['SMASH_SCHEMA_TEST_DB'],user='root',password=os.environ['SMASH_SCHEMA_TEST_PASSWORD']))
        (self.private/'config.local.php').write_text('<?php return json_decode('+json.dumps(json.dumps(config))+',true);')
        (self.private/'sync.local.php').write_text("<?php return ['enabled'=>true,'key'=>'"+'1'*64+"'];")
        (self.site/'data/public.json').write_text(canonical(self.public))
    @contextlib.contextmanager
    def serving(self):
        with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
        server=subprocess.Popen(['php','-d','display_errors=0','-S',f'127.0.0.1:{port}','-t',str(self.site)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        self.addCleanup(lambda:server.poll() is None and server.terminate())
        with mock.patch.object(sender,'URL',f'http://127.0.0.1:{port}/ranking-sync.php'):
            import urllib.request,urllib.error
            for _ in range(60):
                try:urllib.request.urlopen(sender.URL,timeout=.2)
                except urllib.error.HTTPError:break
                except OSError:time.sleep(.05)
            try:yield auto.Hosting('1'*64,pause=lambda seconds:self.worker())
            finally:server.terminate();server.wait(timeout=5)
    def worker(self):
        result=subprocess.run(['php','-d','memory_limit=512M',str(self.site/'ranking-worker.php')],text=True,capture_output=True,timeout=30)
        self.assertEqual(result.stderr,'');data=json.loads(result.stdout);self.assertTrue(data['ok'],data);self.last_peak=data['peakMemoryBytes'];return data
    def dump(self):
        out={}
        for table in tuple(CONTEXT_COLUMNS)+('analysis_context_batches','analysis_context_players','analysis_game_scores'):
            cols=[r[0] for r in sql(self.db,'SHOW COLUMNS FROM '+table) if r[0] not in ('updated_at','imported_at')]
            out[table]=sorted(sql(self.db,'SELECT '+','.join(cols)+' FROM '+table),key=repr)
        return out
    def test_owner_renewal_resumes_old_partial_after_original_expiry_without_reset(self):
        # HTTP fixtures retain their distant deadline so this regression also runs in 2027.
        protected=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            first=PagedSource([9],page_counts={'9':60})
            with mock.patch.object(auto,'MAX_BATCHES',1):report,_=quiet_run(first,host,1687524,now=NOW)
            self.assertEqual(report['pending'],1)
            roster=auto.event_roster(Source([9]),1687524)
            saved=host.inventory(roster)['checkpoint']
            self.assertEqual(saved['coverage']['9']['nextPage'],29)
            resumed=PagedSource([9],page_counts={'9':60})
            report,_=quiet_run(resumed,host,1687524,now=datetime(2026,10,28,tzinfo=timezone.utc))
            self.assertEqual(report['pending'],0);self.assertEqual(report['added'],0)
            self.assertEqual(resumed.history_pages[0],('9',29))
            self.assertNotIn(('9',1),resumed.history_pages)
            self.assertTrue(host.inventory(roster)['checkpoint']['coverage']['9']['complete'])
            # Full replay after completion fetches the roster, no history or new batch.
            before=self.dump();again=PagedSource([9],page_counts={'9':60})
            report,_=quiet_run(again,host,1687524,now=datetime(2026,10,29,tzinfo=timezone.utc))
            self.assertEqual(report['status'],'already_imported');self.assertEqual(again.history_pages,[])
            self.assertEqual(self.dump(),before)
        self.assertEqual(self.protected(),protected);self.assertEqual((self.site/'data/public.json').read_bytes(),public)

    def test_unlinked_source_rows_are_omitted_and_reported_after_confirmed_import(self):
        protected=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            c=UnlinkedSource([9],page_counts={'9':2});report,log=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual((report['status'],report['queries'],report['added'],report['pending']),('imported',3,1,0))
            self.assertEqual(report['unlinkedSetsSkipped'],5);self.assertNotIn('Inventado',log)
            for pid in range(20,25):
                self.assertEqual(sql(self.db,'SELECT id FROM sets WHERE id=%s',(history(pid)['id'],)),())
            self.assertEqual(sql(self.db,'SELECT id FROM sets WHERE id=%s',(history(9)['id'],)),((history(9)['id'],),))
            confirmed=host.inventory(auto.event_roster(Source([9]),1687524))['checkpoint']
            self.assertEqual(confirmed['coverage']['9'],dict(nextPage=3,totalPages=2,complete=True))
        self.assertEqual(self.protected(),protected);self.assertEqual((self.site/'data/public.json').read_bytes(),public)
    def test_receiver_still_rejects_an_unrelated_set_before_any_queue_or_graph_write(self):
        roster=auto.event_roster(Source([9]),1687524)
        data,_=auto.capture_batch(PagedSource(page_counts={'9':1}),auto.merge_state(roster,None,[]))
        data['sets']={str(history(20)['id']):history(20)};data['audit']['seconds']=1
        state=auto.merge_state(roster,None,[]);state['coverage']=copy.deepcopy(data['coverage'])
        p=package(data);env=dict(operation='analysis_import',eventId=1687524,baseRevision=None,package=p,checkpoint=state)
        before=self.dump();protected=self.protected()
        with self.serving() as host:
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_unrelated_set'):host.call(env)
        self.assertEqual(self.dump(),before);self.assertEqual(self.protected(),protected)
        self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM sync_jobs WHERE kind='player_history'")[0][0],0)
    def test_import_once_new_registration_and_frozen_ranking_over_real_signed_http(self):
        before=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            c=Source([9]);first,log=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual(first['registered'],1);self.assertEqual(first['added'],1);self.assertEqual(first['pending'],0);self.assertEqual(c.history_ids,[9]);self.assertNotIn('Inventado',log)
            state=self.dump();c=Source([9]);second,_=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual(second['status'],'already_imported');self.assertEqual(c.calls,1);self.assertEqual(c.history_ids,[]);self.assertEqual(self.dump(),state)
            c=Source([9,10]);third,_=quiet_run(c,host,1687524,now=NOW);self.assertEqual(third['added'],1);self.assertEqual(c.history_ids,[10])
        self.assertEqual(sql(self.db,'SELECT COUNT(*) FROM analysis_context_batches')[0][0],2)
        self.assertEqual(sql(self.db,'SELECT COUNT(*) FROM sync_jobs WHERE kind="player_history"')[0][0],2)
        self.assertEqual(self.protected(),before);self.assertEqual((self.site/'data/public.json').read_bytes(),public);self.assertLess(self.last_peak,512*1024*1024)
    def test_missing_007_rejects_before_history_or_queue_write(self):
        sql(self.db,"DELETE FROM schema_migrations WHERE version='007_analysis_context'");before=self.dump();protected=self.protected()
        try:
            with self.serving() as host,contextlib.redirect_stdout(io.StringIO()):
                c=Source([9])
                with self.assertRaisesRegex(sender.SyncStopped,'analysis_migration_required'):auto.run(c,host,1687524,now=NOW)
                self.assertEqual(c.calls,1);self.assertEqual(c.history_ids,[])
            self.assertEqual(self.dump(),before);self.assertEqual(self.protected(),protected);self.assertEqual(sql(self.db,'SELECT COUNT(*) FROM sync_jobs')[0][0],0)
        finally:sql(self.db,"INSERT INTO schema_migrations(version) VALUES ('007_analysis_context')")
    def test_known_registrant_does_not_consume_history_queries(self):
        with self.serving() as host:
            c=Source([1]);result,_=quiet_run(c,host,1687524,now=NOW)
        self.assertEqual((result['known'],result['added'],result['pending'],c.calls),(1,0,0,1))
        self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM sync_jobs WHERE kind='player_history'")[0][0],0)
    def test_two_bounded_batches_resume_next_run_without_restarting_pages(self):
        protected=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            c=Source([9],pages=60);report,_=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual((report['pending'],report['queries'],report['added']),(1,57,1))
            self.assertEqual([report['metrics'][k] for k in ('batchesConfirmed','playersAdvanced','pagesConfirmed','historiesCompleted','seasonSetsInConfirmedBatches')],[2,1,56,0,2])
            inventory=host.inventory(auto.event_roster(Source([9]),1687524))
            self.assertEqual(inventory['checkpoint']['coverage']['9']['nextPage'],57)
            self.assertEqual(inventory['checkpoint']['pages'],[])
            c=Source([9],pages=60);report,_=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual((report['pending'],report['queries'],report['added']),(0,5,0))
            self.assertEqual([report['metrics'][k] for k in ('batchesConfirmed','playersAdvanced','pagesConfirmed','historiesCompleted')],[1,1,4,1])
            self.assertEqual(host.inventory(auto.event_roster(Source([9]),1687524))['checkpoint']['coverage']['9']['nextPage'],61)
            repeated,_=quiet_run(Source([9],pages=60),host,1687524,now=NOW)
            self.assertEqual(repeated['status'],'already_imported')
            self.assertTrue(all(repeated['metrics'][k]==0 for k in auto.COUNTERS))
        self.assertEqual(self.protected(),protected);self.assertEqual((self.site/'data/public.json').read_bytes(),public)
    def test_partial_large_roster_keeps_unqueried_roots_after_canonical_key_sort(self):
        # More roots than fit in one batch leaves real untouched default coverage.
        # The same strict receiver must still accept both touched/untouched roots
        # after JSON canonicalization, without relying on the old unfair scheduler.
        ids=list(range(9,44))
        with self.serving() as host,mock.patch.object(auto,'MAX_BATCHES',1):
            c=PagedSource(ids);report,_=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual((report['pending'],report['queries'],report['added']),(35,29,28))
            saved=host.inventory(auto.event_roster(Source(ids),1687524))
            old=copy.deepcopy(saved['checkpoint']['coverage'])
            self.assertEqual(sum(v['nextPage']==1 for v in old.values()),7)
            self.assertEqual(old['43'],dict(nextPage=1,totalPages=None,complete=False))
            c=PagedSource(ids);report,_=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual(report['added'],7)
            saved=host.inventory(auto.event_roster(Source(ids),1687524))
            self.assertTrue(all(v['nextPage']>1 for v in saved['checkpoint']['coverage'].values()))
            for pid,page in c.history_pages:self.assertGreaterEqual(page,old[pid]['nextPage'])

    def test_multi_root_legacy_checkpoint_new_order_python_php_parity_and_replay(self):
        # Import an actual legacy-shaped one-root checkpoint through the existing
        # receiver, then add unknown roots. SQL already knows root 9 at this point.
        protected=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            legacy_roster=auto.event_roster(Source([9]),1687524)
            data,legacy=auto.capture_batch(PagedSource(),auto.merge_state(legacy_roster,None,[]))
            data['audit']['seconds']=1;legacy['pages']={}
            host.deliver(dict(operation='analysis_import',eventId=1687524,baseRevision=None,package=package(data),checkpoint=legacy))
            roster=auto.event_roster(Source(range(9,37)),1687524);inventory=host.inventory(roster)
            initial=auto.merge_state(roster,inventory['checkpoint'],inventory['knownIds'])
            c=PagedSource();data,next_state=auto.capture_batch(c,initial);data['audit']['seconds']=1
            changed={pid for pid in next_state['coverage'] if next_state['coverage'][pid]!=initial['coverage'][pid]}
            data['roster']=copy.deepcopy(roster)
            data['roster']['players']={pid:roster['players'][pid] for pid in changed}
            data['coverage']={pid:next_state['coverage'][pid] for pid in changed}
            p=package(data);next_state['pages']={}
            env=dict(operation='analysis_import',eventId=1687524,baseRevision=inventory['revision'],package=p,checkpoint=next_state)
            baseline=self.dump();self.assertEqual(load(self.db,p)['status'],'validated_no_writes')
            self.assertEqual(self.dump(),baseline)
            # Snapshot Python's fully validated transaction at commit, then let
            # its finally rollback leave the identical baseline for the PHP worker.
            expected=[]
            with mock.patch.object(self.db,'commit',side_effect=lambda:expected.append(self.dump())):
                self.assertEqual(load(self.db,p,apply=True)['status'],'imported')
            self.assertEqual(self.dump(),baseline);self.assertEqual(len(expected),1)
            host.deliver(env);self.assertEqual(self.dump(),expected[0])
            state=self.dump();replay=host.deliver(env)
            self.assertEqual(replay['status'],'succeeded');self.assertEqual(self.dump(),state)
            self.assertEqual(load(self.db,p,apply=True)['status'],'already_imported')
            confirmed=host.inventory(roster)['checkpoint']['coverage']
            self.assertGreater(confirmed['9']['nextPage'],legacy['coverage']['9']['nextPage'])
            self.assertEqual(confirmed['36'],dict(nextPage=1,totalPages=None,complete=False))
        self.assertEqual(self.protected(),protected)
        self.assertEqual((self.site/'data/public.json').read_bytes(),public)

    def test_source_failure_does_not_queue_partial_capture(self):
        class Broken(Source):
            def query(self,q,v):
                if q!=auto.EVENT_ROSTER and v['page']==2:
                    self.calls+=1;raise auto.APIError('Invented upstream failure')
                return super().query(q,v)
        before=self.dump();protected=self.protected()
        with self.serving() as host,contextlib.redirect_stdout(io.StringIO()) as output:
            with self.assertRaises(auto.APIError):auto.run(Broken([9,10,11,12],pages=10),host,1687524,now=NOW)
        self.assertIn('"status": "failed"',output.getvalue());self.assertNotIn('upstream',output.getvalue())
        self.assertEqual(self.dump(),before);self.assertEqual(self.protected(),protected)
        self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM sync_jobs WHERE kind='player_history'")[0][0],0)
    def test_expired_server_rejects_without_queue_or_graph_write(self):
        lib=self.site/'rival-sync-lib.php';lib.write_text(lib.read_text().replace('2099-10-26T06:00:00Z','2000-10-26T06:00:00Z'))
        before=self.dump()
        with self.serving() as host,contextlib.redirect_stdout(io.StringIO()):
            c=Source([9])
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_authorization_expired'):auto.run(c,host,1687524,now=NOW)
        self.assertEqual(c.calls,1);self.assertEqual(self.dump(),before);self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM sync_jobs WHERE kind='player_history'")[0][0],0)
    def test_unclarified_scope_rejects_without_history_queue_or_graph_write(self):
        lib=self.site/'rival-sync-lib.php';lib.write_text(lib.read_text().replace('RC_ENTITY_INSERTS_AUTHORIZED=true','RC_ENTITY_INSERTS_AUTHORIZED=false'))
        before=self.dump()
        with self.serving() as host,contextlib.redirect_stdout(io.StringIO()):
            c=Source([9])
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_entity_authorization_required'):auto.run(c,host,1687524,now=NOW)
        self.assertEqual(c.calls,1);self.assertEqual(self.dump(),before);self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM sync_jobs WHERE kind='player_history'")[0][0],0)
    def test_registrant_without_history_has_no_invented_sets(self):
        class NoHistory(Source):
            def query(self,q,v):
                result=super().query(q,v)
                if q!=auto.EVENT_ROSTER:result['player']['sets']=dict(pageInfo=dict(total=0,totalPages=0),nodes=[])
                return result
        before=sql(self.db,'SELECT COUNT(*) FROM sets')[0][0]
        with self.serving() as host:
            result,_=quiet_run(NoHistory([9]),host,1687524,now=NOW)
        self.assertEqual((result['added'],result['pending']),(1,0));self.assertEqual(sql(self.db,'SELECT COUNT(*) FROM sets')[0][0],before)
    def test_dense_bounded_batch_size_memory_and_existing_graph_unchanged(self):
        with self.serving() as host:
            client=DenseSource([9],pages=28);roster=auto.event_roster(client,1687524);initial=host.inventory(roster)
            began=time.monotonic();data,state=auto.capture_batch(client,auto.merge_state(roster,None,[]));data['audit']['seconds']=1
            state['pages']={};p=package(data);env=dict(operation='analysis_import',eventId=1687524,baseRevision=None,package=p,checkpoint=state)
            body=sender.encode_transport(env);raw=len(gzip.decompress(body));before=self.protected()
            self.assertEqual(data['audit']['requests'],28);self.assertEqual(len(p['content']['entities']['sets']),140)
            self.assertEqual(len(p['content']['entities']['games']),1400);self.assertLess(len(body),4*1024*1024);self.assertLess(raw,8*1024*1024)
            host.deliver(env);self.assertLess(self.last_peak,512*1024*1024);self.assertEqual(self.protected(),before)
            print(json.dumps(dict(syntheticBatch=dict(sets=140,games=1400,selections=2800,sourceQueries=28,compressedBytes=len(body),rawBytes=raw,workerPeakBytes=self.last_peak,seconds=round(time.monotonic()-began,3)))))
    def test_dense_fair_batch_many_roots_stays_inside_receiver_size_and_memory_limits(self):
        before=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            client=DenseSource(range(9,37),pages=1000)
            roster=auto.event_roster(client,1687524)
            began=time.monotonic();data,state=auto.capture_batch(client,auto.merge_state(roster,None,[]))
            data['audit']['seconds']=1;state['pages']={};p=package(data)
            env=dict(operation='analysis_import',eventId=1687524,baseRevision=None,package=p,checkpoint=state)
            body=sender.encode_transport(env);raw=len(gzip.decompress(body))
            self.assertEqual(data['audit']['playersQueried'],28);self.assertEqual(data['audit']['requests'],28)
            for table,count in (('sets',140),('games',1400),('game_selections',2800)):
                self.assertEqual(len(p['content']['entities'][table]),count)
            self.assertLess(len(body),4*1024*1024);self.assertLess(raw,8*1024*1024)
            host.deliver(env);self.assertLess(self.last_peak,512*1024*1024)
            confirmed=host.inventory(roster)['checkpoint']
            self.assertEqual(len(confirmed['coverage']),28)
            self.assertTrue(all(v['nextPage']==2 for v in confirmed['coverage'].values()))
            print(json.dumps(dict(syntheticFairBatch=dict(roots=28,sets=140,games=1400,selections=2800,sourceQueries=28,
                compressedBytes=len(body),rawBytes=raw,workerPeakBytes=self.last_peak,seconds=round(time.monotonic()-began,3)))))
        self.assertEqual(self.protected(),before);self.assertEqual((self.site/'data/public.json').read_bytes(),public)
    def test_committed_batch_recovers_private_checkpoint_after_interrupted_worker(self):
        with self.serving() as host:
            roster=auto.event_roster(Source([9]),1687524);initial=host.inventory(roster)
            data,state=auto.capture_batch(Source([9]),auto.merge_state(roster,None,[]));data['audit']['seconds']=1
            p=package(data);state['pages']={}
            env=dict(operation='analysis_import',eventId=1687524,baseRevision=initial['revision'],package=p,checkpoint=state)
            body=sender.encode_transport(env);digest=hashlib.sha256(body).hexdigest();queued=host.call(env)
            dry=load(self.db,p);load(self.db,p,apply=True) # Simulated kill just after commit, before active checkpoint rename.
            candidate=self.private/'analysis-context'/f'1687524.json.{digest}.pending'
            candidate.write_text(canonical(dict(revision=digest,checkpoint=state,lastResult=dict(dry,status='imported'))))
            sql(self.db,"UPDATE sync_jobs SET status='running' WHERE deduplication_key=%s",(digest,))
            self.worker();saved=host.inventory(roster)
            self.assertEqual(saved['revision'],digest);self.assertEqual(saved['lastResult']['newRosterPlayers'],1);self.assertFalse(candidate.exists())
            self.assertEqual(sql(self.db,'SELECT COUNT(*) FROM analysis_context_batches')[0][0],1)
            c=Source([9]);result,_=quiet_run(c,host,1687524,now=NOW)
            self.assertEqual(result['status'],'already_imported');self.assertEqual(c.calls,1)
    def test_stale_checkpoint_or_rewind_is_rejected_before_queue_insert(self):
        with self.serving() as host:
            roster=auto.event_roster(Source([9]),1687524);initial=host.inventory(roster)
            data,state=auto.capture_batch(Source([9],pages=60),auto.merge_state(roster,None,[]));data['audit']['seconds']=1
            state['pages']={};p=package(data)
            env=dict(operation='analysis_import',eventId=1687524,baseRevision=initial['revision'],package=p,checkpoint=state)
            host.deliver(env)
            stale=copy.deepcopy(env);stale['package']['content']['audit']['seconds']=2;stale['package']['sha256']=digest(stale['package']['content'])
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_checkpoint_conflict'):host.call(stale)
            saved=host.inventory(roster);stale['baseRevision']=saved['revision']
            with self.assertRaises(sender.SyncStopped):host.call(stale)
            self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM sync_jobs WHERE kind='player_history'")[0][0],1)
    def test_python_php_identical_tables_and_rollback_on_failure(self):
        p=package(fixtures.sample()[0]);p['content']['audit']['seconds']=1;p['sha256']=digest(p['content']);before=self.protected()
        load(self.db,p,apply=True);expected=self.dump();self.assertEqual(self.protected(),before)
        self.clean();raw,public=national_fixture();import_package(self.db,build_package(raw,public),apply=True);before=self.protected()
        self.assertEqual(php('dry',p)['result']['status'],'validated_no_writes');self.assertEqual(php('apply',p)['result']['status'],'imported')
        self.assertEqual(self.dump(),expected);self.assertEqual(php('apply',p)['result']['status'],'already_imported');self.assertEqual(self.protected(),before)
        sql(self.db,'DELETE FROM analysis_context_players');sql(self.db,'DELETE FROM analysis_context_batches');sql(self.db,'DELETE FROM analysis_game_scores')
        # A late SQL exception after base-entity insertion must roll the entire new batch back.
        data,_=fixtures.sample();m=data['sets'].pop('7777');m['id']=8888;data['sets']['8888']=m
        for i,g in enumerate(m['games']):g['id']=88880+i
        p2=package(data);p2['content']['audit']['seconds']=1;p2['sha256']=digest(p2['content']);snapshot=self.dump()
        sql(self.db,"CREATE TRIGGER reject_analysis_score BEFORE INSERT ON analysis_game_scores FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='invented failure'")
        try:self.assertFalse(php('apply',p2)['ok']);self.assertEqual(self.dump(),snapshot)
        finally:sql(self.db,'DROP TRIGGER reject_analysis_score')

    def test_corrected_analysis_identity_python_php_parity_and_atomic_failure(self):
        old=package(fixtures.sample()[0]);p=package(fixtures.corrected_sample())
        load(self.db,old,apply=True);before=self.protected()
        py=load(self.db,p,apply=True);expected=self.dump()
        audit=sql(self.db,"SELECT action,entity_type,entity_id,details FROM audit_log WHERE action='analysis_entrant_identity_reconciled'")
        self.clean();raw,public=national_fixture();import_package(self.db,build_package(raw,public),apply=True)
        load(self.db,old,apply=True);snapshot=self.dump();before=self.protected()
        dry=php('dry',p);self.assertTrue(dry['ok'],dry);self.assertEqual(dry['result']['identityReconciliations'],1)
        self.assertEqual(self.dump(),snapshot)
        # A failure after the identity update rolls back the mapping, timestamp and audit.
        sql(self.db,"CREATE TRIGGER reject_analysis_score BEFORE INSERT ON analysis_game_scores FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='invented failure'")
        try:
            self.assertFalse(php('apply',p)['ok']);self.assertEqual(self.dump(),snapshot)
            self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM audit_log WHERE action='analysis_entrant_identity_reconciled'"),((0,),))
        finally:sql(self.db,'DROP TRIGGER reject_analysis_score')
        result=php('apply',p);self.assertTrue(result['ok'],result);self.assertEqual(result['result'],py)
        self.assertEqual(self.dump(),expected)
        self.assertEqual(sql(self.db,"SELECT action,entity_type,entity_id,details FROM audit_log WHERE action='analysis_entrant_identity_reconciled'"),audit)
        self.assertEqual(php('apply',p)['result']['status'],'already_imported')
        self.assertFalse(php('apply',old)['ok']);self.assertEqual(self.protected(),before)

    def test_identity_guardrails_match_php_and_python(self):
        old=package(fixtures.sample()[0]);load(self.db,old,apply=True);p=package(fixtures.corrected_sample())
        def rejects():
            snapshot=self.dump();protected=self.protected()
            with self.assertRaises(ValueError):load(self.db,p,apply=True)
            result=php('apply',p);self.assertFalse(result['ok']);self.assertEqual(result['reason'],'analysis_identity_conflict')
            self.assertEqual(self.dump(),snapshot);self.assertEqual(self.protected(),protected)
        cut=sql(self.db,'SELECT MIN(id) FROM cuts')[0][0]
        sql(self.db,"INSERT INTO cut_events(cut_id,scope,event_id,tournament_name,event_name,event_date) VALUES (%s,'combined',777,'Inventado','Singles','2026-02-01')",(cut,))
        rejects();sql(self.db,'DELETE FROM cut_events WHERE event_id=777')
        sql(self.db,"UPDATE entrants SET synced_at='2026-10-05 06:00:00' WHERE id=7772")
        rejects();sql(self.db,'UPDATE entrants SET synced_at=%s WHERE id=7772',(old['content']['entities']['entrants'][0]['synced_at'],))
        sql(self.db,"UPDATE sets SET synced_at='2026-10-06 06:00:00' WHERE id=7777")
        rejects();sql(self.db,'UPDATE sets SET synced_at=%s WHERE id=7777',(old['content']['entities']['sets'][0]['synced_at'],))
        sql(self.db,'DELETE FROM analysis_context_players');sql(self.db,'DELETE FROM analysis_context_batches')
        rejects()

    def retry_analysis(self,job,apply=False):
        args=['php',str(self.site/'ranking-worker.php'),'--retry-analysis-job='+str(job)]
        if apply:args.append('--apply')
        result=subprocess.run(args,text=True,capture_output=True,timeout=30)
        self.assertEqual(result.stderr,'');return json.loads(result.stdout)

    def test_failed_identity_job_review_and_audited_retry_preserve_checkpoint_and_resume(self):
        protected=self.protected();public=(self.site/'data/public.json').read_bytes()
        with self.serving() as host:
            roster=auto.event_roster(Source([9]),1687524)
            data,_=fixtures.sample();data['roster']=roster;data['capturedAt']='2026-10-14T06:00:00Z'
            data['coverage']={'9':dict(nextPage=2,totalPages=2,complete=False)}
            state=auto.merge_state(roster,None,[]);state['coverage']=copy.deepcopy(data['coverage']);state['pages']={}
            initial=dict(operation='analysis_import',eventId=1687524,baseRevision=None,package=package(data),checkpoint=state)
            host.deliver(initial);saved=host.inventory(roster)
            data['capturedAt']='2026-10-15T06:00:00Z'
            data['sets']['7777']['slots'][0]['entrant']['participants'][0]['player']['id']=2
            extra=copy.deepcopy(data['sets']['7777']);extra['id']=8888
            for g in extra['games']:g['id']+=10000
            data['sets']['8888']=extra
            data['coverage']={'9':dict(nextPage=3,totalPages=2,complete=True)}
            state=copy.deepcopy(state);state['coverage']=copy.deepcopy(data['coverage'])
            env=dict(operation='analysis_import',eventId=1687524,baseRevision=saved['revision'],package=package(data),checkpoint=state)
            accepted=host.call(env);job=accepted['jobId']
            sql(self.db,"UPDATE sync_jobs SET status='failed',requests_count=1,started_at='2026-10-15 06:00:01',finished_at='2026-10-15 06:00:02',error_code='analysis_identity_conflict' WHERE id=%s",(job,))
            snapshot=self.dump();checkpoint=(self.private/'analysis-context/1687524.json').read_bytes()
            with self.assertRaisesRegex(sender.SyncStopped,'analysis_failed_job_requires_review'):host.inventory(roster)
            self.assertEqual(self.retry_analysis(job)['plan']['identityReconciliations'],1)
            self.assertEqual(self.dump(),snapshot)
            self.assertEqual(sql(self.db,'SELECT status FROM sync_jobs WHERE id=%s',(job,)),(('failed',),))
            hash_=sql(self.db,'SELECT deduplication_key FROM sync_jobs WHERE id=%s',(job,))[0][0]
            file=self.private/'ranking-inbox'/(hash_+'.json.gz');body=file.read_bytes()
            file.write_bytes(b'corrupt invented envelope')
            try:self.assertEqual(self.retry_analysis(job,True)['reason'],'transport_hash_invalid')
            finally:file.write_bytes(body)
            # Only the reviewed identity failure is eligible; another worker excludes maintenance.
            sql(self.db,"UPDATE sync_jobs SET error_code='parity_failed' WHERE id=%s",(job,))
            self.assertEqual(self.retry_analysis(job,True)['reason'],'retry_not_allowed')
            sql(self.db,"UPDATE sync_jobs SET error_code='analysis_identity_conflict' WHERE id=%s",(job,))
            sql(self.db,"SELECT GET_LOCK('smash-ranking-worker-v1',0)")
            try:self.assertEqual(self.retry_analysis(job,True)['reason'],'worker_busy')
            finally:sql(self.db,"SELECT RELEASE_LOCK('smash-ranking-worker-v1')")
            self.assertEqual(self.retry_analysis(job,True)['status'],'queued')
            self.assertEqual((self.private/'analysis-context/1687524.json').read_bytes(),checkpoint)
            self.assertEqual(sql(self.db,"SELECT requests_count,error_code,finished_at FROM sync_jobs WHERE id=%s",(job,))[0][:2],(1,'analysis_identity_conflict'))
            self.assertEqual(self.retry_analysis(job,True)['reason'],'retry_not_allowed')
            self.worker();self.assertEqual(host.inventory(roster)['checkpoint']['coverage']['9']['nextPage'],3)
            self.assertEqual(sql(self.db,'SELECT status,requests_count FROM sync_jobs WHERE id=%s',(job,)),(('succeeded',2),))
            self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM audit_log WHERE action='analysis_import_retry' AND entity_id=%s",(str(job),)),((1,),))
            self.assertEqual(sql(self.db,'SELECT player_id FROM entrant_players WHERE entrant_id=7771'),((2,),))
            host.deliver(env) # transport replay does not duplicate either audit action
            self.assertEqual(sql(self.db,"SELECT COUNT(*) FROM audit_log WHERE action='analysis_entrant_identity_reconciled'"),((1,),))
        self.assertEqual(self.protected(),protected);self.assertEqual((self.site/'data/public.json').read_bytes(),public)

if __name__=='__main__':unittest.main(verbosity=2)
