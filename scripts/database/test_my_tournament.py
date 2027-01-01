"""Invented pools only; no production credentials, network capture or writes."""
import copy,gzip,json,os,subprocess,tempfile,time,unittest
from pathlib import Path
from datetime import datetime,timezone
from unittest import mock
import my_tournament_sync as sync
import test_accounts_http as account_tests
ROOT=Path(__file__).resolve().parents[2];SITE=ROOT/'ranking-smash-ultimate'
NOW=1792274400


def sample():
    entrants=[dict(id=str(100+i),playerId=str(pid),tag=tag,initialSeed=i) for i,(pid,tag) in enumerate([(184005,'Yo'),(8999002,'Rival fuerte'),(8999003,'Rival seed'),(8999004,'Otro rival'),(8999005,'PRIVADO OTRO POOL')],1)]
    def slot(i,en=None,seed=None,prior=None):return dict(index=i,entrantId=en,seedId=seed,prereqId=prior,prereqType='set' if prior else None,prereqPlacement=1 if prior else None)
    group=dict(id='301',phaseId='201',phaseName='Pools',phaseOrder=1,identifier='B4',state=1,bracketType='DOUBLE_ELIMINATION',startAt=None,timeSource=None,dataAvailable=True,setsAvailable=True,
        seeds=[dict(id=str(400+i),entrantId=str(100+i),seed=i,groupSeed=i,isBye=False) for i in range(1,5)],
        sets=[dict(id='preview_1',round=1,roundText='Winners Round 1',startAt=None,state=1,winnerId=None,slots=[slot(0,'101','401'),slot(1,'104','404')]),dict(id='preview_2',round=1,roundText='Winners Round 1',startAt=None,state=1,winnerId=None,slots=[slot(0,'102','402'),slot(1,'103','403')]),dict(id='preview_3',round=2,roundText='Winners Final',startAt=None,state=1,winnerId=None,slots=[slot(0,prior='preview_1'),slot(1,prior='preview_2')])])
    other=copy.deepcopy(group);other.update(id='302',identifier='C7',seeds=[dict(id='405',entrantId='105',seed=5,groupSeed=1,isBye=False)],sets=[])
    return dict(schemaVersion=1,kind='my_tournament_bracket',capturedAt=datetime.fromtimestamp(NOW,timezone.utc).isoformat(),event=dict(id='1687524',tournamentId='942547',name='ULTIMATE Singles',tournamentName='LEGENDS7',slug='tournament/legends7/event/ultimate-singles',country='SV',startAt=1792857600,endAt=1792987200,timezone='America/El_Salvador'),registrationState='published',entrants=entrants,groups=[group,other],audit=dict(requests=2,batches=1,elapsedMilliseconds=1000))


def bridge(value):
    code="require 'ranking-smash-ultimate/mi-torneo.php';$v=json_decode(stream_get_contents(STDIN),true);try{if($v['mode']==='validate'){mt_validate($v['p']);$r=['valid'=>true];}elseif($v['mode']==='response'){$r=mt_response($v['p'],$v['player'],$v['public'],$v['now']??"+str(NOW)+",$v['chosen']??[],$v['archive']??false);}else{$r=mt_receive($v['site'],base64_decode($v['body']),"+str(NOW)+");}echo json_encode(['ok'=>true,'result'=>$r]);}catch(Throwable $e){echo json_encode(['ok'=>false]);}"
    run=subprocess.run(['php','-d','memory_limit=512M','-r',code],input=json.dumps(value),capture_output=True,text=True,cwd=ROOT,timeout=15)
    if run.stderr:raise AssertionError(run.stderr)
    return json.loads(run.stdout)


class Source:
    def __init__(self,hidden=False,fail=False):self.calls=0;self.hidden=hidden;self.fail=fail
    def query(self,q,v):
        self.calls+=1;p=sample();groups=p['groups']
        def connection(rows):return dict(nodes=rows,pageInfo=dict(total=len(rows),totalPages=1 if rows else 0))
        if q==sync.META:
            e=dict(id=1687524,name='ULTIMATE Singles',slug=p['event']['slug'],startAt=1792857600,type=1,isOnline=False,videogame=dict(id=1386),tournament=dict(id=942547,name='LEGENDS7',countryCode='SV',startAt=1792854000,endAt=1792987200,timezone='America/El_Salvador'),phases=[])
            e['entrants']=None if self.hidden else connection([dict(id=x['id'],name=x['tag'],initialSeedNum=x['initialSeed'],participants=[dict(player=dict(id=x['playerId'],gamerTag=x['tag']))]) for x in p['entrants']])
            e['phaseGroups']=[dict(id=g['id'],displayIdentifier=g['identifier'],phase=dict(id=g['phaseId'],name=g['phaseName'],phaseOrder=1),state=1,bracketType='DOUBLE_ELIMINATION',startAt=None,firstRoundTime=None,wave=None) for g in groups]
            return dict(event=e)
        if self.fail:raise sync.APIError('NEVER PRINT PERSON OR TOKEN')
        out={}
        for i in range(3):
            if 'id'+str(i) not in v:continue
            g=next(g for g in groups if g['id']==v['id'+str(i)])
            out['g'+str(i)]=dict(id=g['id'],seeds=connection([dict(id=s['id'],seedNum=s['seed'],groupSeedNum=s['groupSeed'],isBye=s['isBye'],entrant=dict(id=s['entrantId'])) for s in g['seeds']]),sets=connection([dict(id=s['id'],round=s['round'],fullRoundText=s['roundText'],startAt=s['startAt'],state=s['state'],winnerId=None,slots=[dict(entrant=dict(id=x['entrantId']) if x['entrantId'] else None,seed=dict(id=x['seedId']) if x['seedId'] else None,prereqId=x['prereqId'],prereqType=x['prereqType'],prereqPlacement=x['prereqPlacement']) for x in s['slots']]) for s in g['sets']]))
        return out


def capture_2026(source):
    # Legends 7 snapshots belong to the 2026 pilot, regardless of the CI runner's date.
    with mock.patch.object(sync, 'datetime', wraps=datetime) as capture_clock:
        capture_clock.now.return_value = datetime.fromtimestamp(NOW, timezone.utc)
        return sync.capture(source, 1687524)


class Contracts(unittest.TestCase):
    def test_capture_actual_schema_list_groups_and_bounded_hidden_roster(self):
        from graphql import parse
        parse(sync.META);parse(sync.ROSTER)
        c=Source();p=capture_2026(c);self.assertEqual((c.calls,len(p['groups'])),(2,2));self.assertTrue(bridge(dict(mode='validate',p=p))['ok'])
        c=Source(hidden=True);p=capture_2026(c);self.assertEqual(c.calls,1);self.assertEqual(p['registrationState'],'unavailable');self.assertEqual(p['groups'],[])
        with self.assertRaises(sync.APIError):capture_2026(Source(fail=True))
    def test_independent_pagination_ignores_exhausted_connection_without_losing_rows(self):
        class Pages(Source):
            def query(self,q,v):
                d=super().query(q,v)
                if q==sync.META:return d
                for i in range(3):
                    k='g'+str(i)
                    if k not in d or v['id'+str(i)]!='301':continue
                    if v['page'+str(i)]==1:
                        d[k]['sets']['pageInfo']=dict(total=3,totalPages=2)
                        d[k]['sets']['nodes']=d[k]['sets']['nodes'][:2]
                    else:
                        d[k]['seeds']=dict(pageInfo=dict(total=0,totalPages=0),nodes=[])
                        d[k]['sets']['pageInfo']=dict(total=3,totalPages=2)
                        d[k]['sets']['nodes']=d[k]['sets']['nodes'][2:]
                return d
        p=capture_2026(Pages());self.assertEqual((len(p['groups'][0]['seeds']),len(p['groups'][0]['sets'])),(4,3))
    def test_signed_receiver_stores_private_file_without_database_configuration(self):
        import socket,shutil,time,urllib.request,urllib.error
        from publish_sql import signature
        with tempfile.TemporaryDirectory() as d:
            home=Path(d);site=home/'site';site.mkdir();private=home/'private-smash';private.mkdir()
            for name in ('database.php','ranking-import.php','rival-import.php','rival-sync-lib.php','ranking-sync-lib.php','ranking-sync.php','bracket-store.php','characters.js'):shutil.copyfile(SITE/name,site/name)
            (private/'sync.local.php').write_text("<?php return ['enabled'=>true,'key'=>'"+'1'*64+"'];")
            # Future-proof ONLY the disposable fixture: production deadlines remain fixed.
            f=site/'bracket-store.php';f.write_text(f.read_text().replace('const MT_END=1792987200','const MT_END=4102444800').replace('^2026-',r'^\d{4}-'))
            with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
            server=subprocess.Popen(['php','-d','display_errors=0','-S',f'127.0.0.1:{port}','-t',str(site)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            try:
                url=f'http://127.0.0.1:{port}/ranking-sync.php'
                for _ in range(60):
                    try:urllib.request.urlopen(url,timeout=.2)
                    except urllib.error.HTTPError:break
                    except OSError:time.sleep(.05)
                p=sample();p['capturedAt']=datetime.now(timezone.utc).isoformat();body=gzip.compress(json.dumps(p).encode());stamp=str(int(time.time()))
                def send(nonce,signed=True):
                    headers={'Content-Type':'application/vnd.smash.bracket+gzip','X-Smash-Timestamp':stamp,'X-Smash-Nonce':nonce,'X-Smash-Signature':signature('1'*64,stamp,nonce,body) if signed else '0'*64}
                    try:r=urllib.request.urlopen(urllib.request.Request(url,data=body,headers=headers),timeout=10)
                    except urllib.error.HTTPError as error:r=error
                    return r.status,json.loads(r.read())
                self.assertEqual(send('a'*32,False)[0],401)
                self.assertEqual(send('b'*32)[1]['status'],'stored');path=private/'brackets/1687524.json';before=path.read_bytes()
                self.assertEqual(send('c'*32)[1]['status'],'already_stored');self.assertEqual(send('b'*32)[0],409);self.assertEqual(path.read_bytes(),before)
                self.assertFalse((private/'config.local.php').exists());self.assertFalse((site/'data/public.json').exists())
            finally:server.terminate();server.wait(timeout=5)
    def test_workflow_limited_main_flag_and_no_public_or_sql_transport(self):
        text=(ROOT/'.github/workflows/smash-my-tournament.yml').read_text()
        for expected in ('19,49 * * * *','SMASH_MY_TOURNAMENT_ENABLED','SMASH_MY_TOURNAMENT_EVENT_ID','refs/heads/main','smash-gt-publication'):self.assertIn(expected,text)
        for forbidden in ('secrets.FTP','MYSQL','upload-artifact','actions/cache'):self.assertNotIn(forbidden,text)
        for f in ('bracket-store.php','mi-torneo.php'):
            text=(SITE/f).read_text()
            for forbidden in ('curl_','UPDATE ','INSERT ','DELETE ','start.gg/gql'):self.assertNotIn(forbidden,text)

    def test_two_validators_reject_foreign_relations_and_unknown_fields(self):
        for mutation in (lambda p:p.update(secret='private'),lambda p:p['groups'][0]['sets'][0]['slots'][1].update(entrantId='105'),lambda p:p['groups'][0]['seeds'][0].update(seed=-1),lambda p:p['groups'][0]['sets'][0]['slots'][0].update(seedId='405'),lambda p:p['audit'].update(requests=61)):
            p=sample();mutation(p)
            with self.assertRaises(ValueError):sync.validate(p)
            self.assertFalse(bridge(dict(mode='validate',p=p))['ok'])
    def test_own_pool_only_first_opponent_path_and_strongest(self):
        p=sample();r=bridge(dict(mode='response',p=p,player='184005',public=dict(players=[dict(id='8999003',rank=3),dict(id='8999002',rank=10)])))['result']
        self.assertEqual(r['status'],'ready');self.assertEqual(len(r['pools']),1);g=r['pools'][0];self.assertEqual(g['group'],'B4');self.assertEqual(g['firstSet']['opponent']['tag'],'Otro rival');self.assertEqual(g['probablePath'][0]['opponent']['tag'],'Rival fuerte');self.assertEqual(g['strongest']['tag'],'Rival seed');self.assertEqual(g['strongestBasis'],'rank');self.assertIsNone(g['start']['timestamp']);self.assertNotIn('PRIVADO',json.dumps(r))
        r=bridge(dict(mode='response',p=p,player='184005',public={}))['result'];self.assertEqual(r['pools'][0]['strongest']['tag'],'Rival fuerte');self.assertEqual(r['pools'][0]['strongestBasis'],'seed')
    def test_finished_tournament_requires_selection_and_membership(self):
        args = dict(mode='response', p=sample(), player='184005', public={}, now=1792987200)
        default = bridge(args)['result']
        self.assertEqual(default['status'], 'no_active_tournament')
        self.assertIsNone(default['event'])
        self.assertEqual(default['pools'], [])
        self.assertEqual([event['id'] for event in default['pastEvents']], ['1687524'])
        opened = bridge(dict(args, archive=True))['result']
        self.assertTrue(opened['archived'])
        self.assertEqual(opened['pools'][0]['group'], 'B4')
        self.assertIsNone(opened['pools'][0]['firstSet'])
        self.assertEqual(opened['pools'][0]['probablePath'], [])
        self.assertNotIn('PRIVADO', json.dumps(opened))
        outsider = bridge(dict(args, archive=True, player='999'))['result']
        self.assertEqual((outsider['event'], outsider['pastEvents'], outsider['pools']), (None, [], []))

    def test_actual_graph_slots_results_and_characters_without_invented_data(self):
        p=sample();g=p['groups'][0]
        g['sets'][0].update(winnerId='101',state=3)
        public=dict(players=[dict(id='184005',rank=1,mains=[dict(characterId='1302',name='Mario',games=8)]),dict(id='8999004',rank=4,mains=[dict(characterId='1319',name='Pikachu',games=3)])])
        r=bridge(dict(mode='response',p=p,player='184005',public=public,chosen={'184005':['1319','1302']}))['result']
        pool=r['pools'][0];me=next(m for m in pool['members'] if m['isMe'])
        self.assertEqual(me['tag'],'Yo');self.assertEqual(me['characters']['source'],'profile');self.assertEqual(me['characters']['mains'][0],dict(characterId='1319',games=None))
        rival=next(m for m in pool['members'] if m['playerId']=='8999004')
        self.assertEqual(rival['characters'],dict(source='detected',mains=[dict(characterId='1319',games=3)]))
        sets=pool['bracket']['sets'];self.assertEqual(len(sets),3)
        final=next(s for s in sets if s['id']=='preview_3')
        self.assertTrue(final['isMine']);self.assertEqual(final['slots'][0]['member']['tag'],'Yo')
        self.assertEqual(final['slots'][0]['from'],dict(setId='preview_1',outcome='winner'))
        self.assertIsNone(final['slots'][1]['member']);self.assertEqual(final['slots'][1]['possibleMember']['tag'],'Rival fuerte')
        self.assertTrue(sets[0]['slots'][0]['isWinner'])
        for match in sets:
            for slot in match['slots']:self.assertIsNone(slot['score'])
        for private in ('entrantId','seedId','prereqId','tournamentId','PRIVADO OTRO POOL'):
            self.assertNotIn(private,json.dumps(r))
        p['groups'][0].update(sets=[],setsAvailable=False)
        pool=bridge(dict(mode='response',p=p,player='184005',public={}))['result']['pools'][0]
        self.assertIsNone(pool['bracket']);self.assertIsNone(pool['members'][0]['characters'])

    def test_pool_time_fallback_bye_and_confirmed_versus_predicted_first_opponent(self):
        p=sample();g=p['groups'][0];g.update(startAt=1792857600,timeSource='wave')
        r=bridge(dict(mode='response',p=p,player='184005',public={}))['result']['pools'][0]
        self.assertEqual(r['firstSet']['time']['source'],'wave');self.assertEqual(r['firstSet']['time']['guatemala'],'24/10/2026 10:00');self.assertEqual(r['firstSet']['time']['local'],'24/10/2026 10:00');self.assertTrue(r['firstSet']['opponentConfirmed'])
        # Verified bye advances the player; an unfilled slot alone never does.
        g['seeds'].append(dict(id='406',entrantId=None,seed=None,groupSeed=None,isBye=True));g['sets'][0]['slots'][1].update(entrantId=None,seedId='406')
        r=bridge(dict(mode='response',p=p,player='184005',public={}))['result']['pools'][0]
        self.assertEqual(r['firstSet']['id'],'preview_3');self.assertFalse(r['firstSet']['opponentConfirmed']);self.assertEqual(r['firstSet']['opponent']['tag'],'Rival fuerte')
        g['seeds'][-1]['isBye']=False
        r=bridge(dict(mode='response',p=p,player='184005',public={}))['result']['pools'][0]
        self.assertEqual(r['firstSet']['id'],'preview_1');self.assertIsNone(r['firstSet']['opponent'])
    def test_cycles_and_missing_seeds_do_not_invent_a_path_or_hang(self):
        p=sample();g=p['groups'][0];g['sets'][1]['slots'][0].update(entrantId=None,seedId=None,prereqId='preview_3',prereqType='set',prereqPlacement=1)
        r=bridge(dict(mode='response',p=p,player='184005',public={}))['result'];self.assertEqual(r['status'],'ready')
        for s in g['seeds']:s['seed']=None
        for en in p['entrants']:en['initialSeed']=None
        r=bridge(dict(mode='response',p=p,player='184005',public={}))['result']['pools'][0];self.assertIsNone(r['strongest']);self.assertIsNone(r['probablePath'][0]['opponent'])

    def test_unknown_registration_unassigned_and_null_times(self):
        for player,status in ((None,'not_registered'),('999','not_registered')):self.assertEqual(bridge(dict(mode='response',p=sample(),player=player,public={}))['result']['status'],status)
        p=sample();p['groups']=[];self.assertEqual(bridge(dict(mode='response',p=p,player='184005',public={}))['result']['status'],'pools_unpublished')
        p.update(registrationState='unavailable',entrants=[]);self.assertEqual(bridge(dict(mode='response',p=p,player='184005',public={}))['result']['status'],'registrations_unavailable')
    def test_atomic_repeat_stale_rejection_and_previous_snapshot_survives(self):
        import base64
        with tempfile.TemporaryDirectory() as d:
            home=Path(d);(home/'site').mkdir();(home/'private-smash').mkdir();p=sample()
            def deliver(p):return bridge(dict(mode='store',p=None,site=str(home/'site'),body=base64.b64encode(gzip.compress(json.dumps(p).encode())).decode()))
            self.assertEqual(deliver(p)['result']['status'],'stored');path=home/'private-smash/brackets/1687524.json';before=path.read_bytes();self.assertEqual(deliver(p)['result']['status'],'already_stored');self.assertEqual(path.read_bytes(),before)
            p['capturedAt']=datetime.fromtimestamp(NOW-10,timezone.utc).isoformat();self.assertFalse(deliver(p)['ok']);self.assertEqual(path.read_bytes(),before)
            p=sample();p['entrants'][0]['playerId']='bad';self.assertFalse(deliver(p)['ok']);self.assertEqual(path.read_bytes(),before)
    def test_schedule_hard_deadline_and_budget(self):
        self.assertEqual(sync.schedule(1687524,1792987200,True),'ended');self.assertEqual(sync.schedule(1687524,1792994400,True),'ended')
        self.assertEqual(sync.schedule(1687524,datetime(2026,10,23,9,19,tzinfo=timezone.utc).timestamp(),False),'due')
        self.assertEqual(sync.schedule(1687524,datetime(2026,10,23,9,49,tzinfo=timezone.utc).timestamp(),False),'not_due')
        self.assertEqual(sync.schedule(1687524,1792857600,False),'due')
        c=Source();b=sync.Budget(c)
        # Direct harmless metadata queries to exercise hard cap, not actual network.
        for _ in range(56):b.query(sync.META,{})
        with self.assertRaises(ValueError):b.query(sync.META,{})
        self.assertEqual(c.calls,56)


@unittest.skipUnless(os.getenv('SMASH_SCHEMA_TEST_DB'),'Disposable SQL service required')
class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        account_tests.AccountHttpTests.setUpClass.__func__(cls)
        for f in ('bracket-store.php','mi-torneo.php','mi-torneo-api.php','mi-torneo-live.php'):__import__('shutil').copyfile(SITE/f,cls.site/f)
        endpoint=cls.site/'mi-torneo-api.php'
        source=endpoint.read_text()
        assert source.count("smash_account_http('https://api.start.gg/gql/alpha',") == 1
        endpoint.write_text(source.replace("smash_account_http('https://api.start.gg/gql/alpha',", 'fixture_tournament_query(') + '''
function fixture_tournament_query(array $body, string $token): array {
    if ($token !== 'qa-token-not-real') throw new RuntimeException('unexpected token');
    $v = $body['variables'];
    $id = $v['event'];
    $dir = dirname(__DIR__).'/private-smash';
    file_put_contents($dir.'/fixture-live-queries', $id."\\n", FILE_APPEND);
    if ($body['query'] === MT_LIVE_ENTRY) {
        if ($v['user'] !== '8999101') throw new RuntimeException('not linked account');
        return ['data'=>['event'=>['id'=>$id, 'type'=>1, 'state'=>'ACTIVE', 'videogame'=>['id'=>1386],
            'userEntrant'=>$id==='90002' ? null : ['id'=>'101','participants'=>[['player'=>['id'=>'184005']]]]]]];
    }
    if ($body['query'] !== MT_LIVE_SETS || $v['entrant'] !== '101' || $id !== '90001') throw new RuntimeException('unexpected request');
    $nodes = json_decode(file_get_contents($dir.'/fixture-live-sets.json'),true);
    return ['data'=>['event'=>['id'=>$id, 'sets'=>['pageInfo'=>['total'=>count($nodes), 'totalPages'=>1], 'nodes'=>$nodes]]]];
}
''')
        (cls.private/'brackets').mkdir();cls.path=cls.private/'brackets/1687524.json'
    @classmethod
    def tearDownClass(cls):account_tests.AccountHttpTests.tearDownClass.__func__(cls)
    def setUp(self):
        account_tests.AccountHttpTests.setUp(self);self.path.write_text(json.dumps(sample()))
        for name in ('mi-torneo-live.local.php','mi-torneo-live-state.json','fixture-live-queries','fixture-live-sets.json'):
            (self.private/name).unlink(missing_ok=True)
    def request(self,path='/mi-torneo-api.php?eventId=1687524',**kw):return account_tests.AccountHttpTests.request(self,path,**kw)
    def test_anonymous_and_methods_get_no_pool(self):
        self.assertEqual(self.request()[0],401);self.assertEqual(self.request(method='POST')[0],401);self.assertEqual(self.request(method='PUT')[0],405);self.assertNotIn('Pools',json.dumps(self.request()[2]))

    def test_pilot_checks_linked_registration_and_updates_to_the_next_assigned_rival(self):
        self.request('/fixture-login.php')
        csrf=self.request('/account-api.php')[2]['csrf']
        post=lambda body,token=csrf:self.request('/mi-torneo-api.php',body=body,csrf=token)
        self.assertEqual(post({'action':'discover'})[2]['reason'],'live_disabled')
        now=int(time.time())
        events=[dict(id=id,name=f'Evento QA {id}',url=f'https://www.start.gg/tournament/qa-{id}/event/singles',startAt=start,endAt=end)
                for id,start,end in [('90001',now-60,now+3600),('90002',now+3600,now+7200),('90003',now+1800,now+7200)]]
        config=dict(enabled=True,token='qa-token-not-real',events=events)
        (self.private/'mi-torneo-live.local.php').write_text('<?php return json_decode('+json.dumps(json.dumps(config))+', true);')
        queries=self.private/'fixture-live-queries'
        self.assertTrue(self.request('/mi-torneo-api.php')[2]['liveAvailable'])
        self.assertEqual(post({'action':'discover'},None)[0],403)
        self.assertEqual(post({'action':'refresh','eventId':'90003'})[2]['reason'],'event_outside_window')
        self.assertEqual(post({'action':'refresh','eventId':'1687524'})[2]['reason'],'event_outside_window')
        self.assertEqual(post({'action':'refresh','eventId':'90001','playerId':'99'})[0],400)
        self.assertFalse(queries.exists())
        status,_,listed=post({'action':'discover'})
        self.assertEqual(status,200)
        self.assertEqual([e['id'] for e in listed['events']],['90001','90003'])
        self.assertNotIn('qa-token-not-real',json.dumps(listed))
        self.assertEqual(post({'action':'discover'})[2],listed)
        self.assertEqual(len(queries.read_text().splitlines()),3)

        def match(id,rival,winner=None):
            return dict(id=id,state=3 if winner else 1,winnerId=winner,completedAt=now if winner else None,
                        fullRoundText='Ronda QA',displayScore='2–0' if winner else None,
                        slots=[dict(entrant=dict(id='101')),dict(entrant=dict(id='102',name='Rival '+rival,participants=[dict(player=dict(id=rival))]))])
        sets=self.private/'fixture-live-sets.json'
        sets.write_text(json.dumps([match('201','8999002')]))
        body={'action':'refresh','eventId':'90001'}
        status,headers,first=post(body)
        self.assertEqual(status,200)
        self.assertIn('no-store',headers['Cache-Control'])
        self.assertEqual(first['nextSet']['opponent']['playerId'],'8999002')
        self.assertEqual(post(body)[2],first)
        self.assertEqual(len(queries.read_text().splitlines()),5)
        cache=self.private/'mi-torneo-live-state.json'
        state=json.loads(cache.read_text());state['cache']={};cache.write_text(json.dumps(state))
        sets.write_text(json.dumps([match('201','8999002','101'),match('202','8999003')]))
        updated=post(body)[2]
        self.assertTrue(updated['lastResult']['won'])
        self.assertEqual(updated['nextSet']['opponent']['playerId'],'8999003')
        self.assertEqual(len(queries.read_text().splitlines()),7)
        state=json.loads(cache.read_text());state['cache']={};state['attempts']=[time.time()]*12;cache.write_text(json.dumps(state))
        self.assertEqual(post(body)[0],429)
        self.assertEqual(len(queries.read_text().splitlines()),7)
    def test_live_session_free_account_owns_pool_and_cannot_choose_another(self):
        self.request('/fixture-login.php');status,headers,r=self.request();self.assertEqual(status,200);self.assertEqual(r['status'],'ready');self.assertEqual(r['pools'][0]['group'],'B4');self.assertNotIn('PRIVADO',json.dumps(r));self.assertIn('no-store',headers['Cache-Control']);self.assertIn('private',headers['Cache-Control'])
        default=self.request('/mi-torneo-api.php')[2]
        if r['archived']:
            self.assertEqual(default['status'],'no_active_tournament')
            self.assertEqual(default['pools'],[])
            self.assertEqual(default['pastEvents'][0]['id'],'1687524')
        for query in ('?playerId=8999005','?pool=302','?event=1687524','?eventId=999','?eventId[]=1687524','?eventId=1687524&playerId=8999005'):self.assertEqual(self.request('/mi-torneo-api.php'+query)[0],400)
        raw=json.dumps(r)
        for field in ('startggId','email','oauth','session','payment','cookie','entrantId','seedId','prereqId'):self.assertNotIn('"'+field+'"',raw)
        # Change real DB linkage: API must not keep trusting an old session identity.
        with self.db.cursor() as q:q.execute('UPDATE users SET player_id=NULL WHERE startgg_user_id=8999101')
        self.assertEqual(self.request()[2]['status'],'not_registered')
        self.request('/fixture-login.php')
        with self.db.cursor() as q:q.execute('UPDATE oauth_connections SET revoked_at=UTC_TIMESTAMP() WHERE user_id=(SELECT id FROM users WHERE startgg_user_id=8999101)')
        self.assertEqual(self.request()[0],401)
    def test_profile_choices_are_scoped_and_revocation_removes_them(self):
        self.request('/fixture-login.php')
        with self.db.cursor() as q:
            q.execute("SELECT id FROM users WHERE startgg_user_id=8999101");uid=q.fetchone()[0]
            q.execute("INSERT INTO user_characters(user_id,position,character_id) VALUES(%s,1,1302)",(uid,))
        status,_,r=self.request();self.assertEqual(status,200)
        me=next(m for m in r['pools'][0]['members'] if m['isMe'])
        self.assertEqual(me['characters']['source'],'profile');self.assertEqual(me['characters']['mains'][0]['characterId'],'1302')
        for private in ('user_id','startgg_user_id','email','position','connection_version'):self.assertNotIn('"'+private+'"',json.dumps(r))
        with self.db.cursor() as q:q.execute("DELETE FROM user_characters WHERE user_id=%s",(uid,))
        # Direct read with an empty own-pool projection cannot return unrelated choices.
        code="require 'ranking-smash-ultimate/mi-torneo.php';echo json_encode(mt_profile_characters(new PDO('sqlite::memory:'),['pools'=>[]]));"
        self.assertEqual(subprocess.check_output(['php','-r',code],cwd=ROOT,text=True),'[]')

    def test_other_pool_profile_and_inactive_profiles_are_not_exposed(self):
        self.request('/fixture-login.php');extra=[]
        try:
            with self.db.cursor() as q:
                for pid,sid in [(8999004,8999204),(8999005,8999205)]:
                    q.execute("INSERT INTO players(id,tag) VALUES(%s,'Inventado')",(pid,))
                    q.execute("INSERT INTO users(startgg_user_id,player_id) VALUES(%s,%s)",(sid,pid));uid=q.lastrowid;extra.append((uid,pid))
                    q.execute("INSERT INTO oauth_connections(user_id,scopes) VALUES(%s,'user.identity')",(uid,))
                    q.execute("INSERT INTO user_characters(user_id,position,character_id) VALUES(%s,1,1897)",(uid,))
            r=self.request()[2];pool=r['pools'][0]
            rival=next(m for m in pool['members'] if m['playerId']=='8999004');self.assertEqual(rival['characters']['source'],'profile')
            self.assertNotIn('8999005',json.dumps(r))
            with self.db.cursor() as q:q.execute("UPDATE oauth_connections SET revoked_at=UTC_TIMESTAMP() WHERE user_id=%s",(extra[0][0],))
            rival=next(m for m in self.request()[2]['pools'][0]['members'] if m['playerId']=='8999004');self.assertIsNone(rival['characters'])
            with self.db.cursor() as q:
                q.execute("UPDATE oauth_connections SET revoked_at=NULL WHERE user_id=%s",(extra[0][0],));q.execute("UPDATE users SET status='disabled' WHERE id=%s",(extra[0][0],))
            rival=next(m for m in self.request()[2]['pools'][0]['members'] if m['playerId']=='8999004');self.assertIsNone(rival['characters'])
        finally:
            with self.db.cursor() as q:
                for uid,pid in extra:
                    for table in ('user_characters','oauth_connections'):q.execute('DELETE FROM '+table+' WHERE user_id=%s',(uid,))
                    q.execute('DELETE FROM users WHERE id=%s',(uid,));q.execute('DELETE FROM players WHERE id=%s',(pid,))

    def test_missing_snapshot_is_honest_and_no_file_is_created(self):
        self.request('/fixture-login.php');self.path.unlink();self.assertEqual(self.request()[2]['status'],'snapshot_unavailable');self.assertFalse(self.path.exists())

if __name__=='__main__':unittest.main(verbosity=2)
