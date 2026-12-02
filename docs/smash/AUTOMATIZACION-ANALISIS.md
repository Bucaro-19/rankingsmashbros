# Automatización del contexto de inscritos — Legends 7

## Recuperación de identidades de análisis — 1/dic/2026

El job 209 quedó failed con `analysis_identity_conflict`: una captura de noviembre traía un player ID diferente para el mismo entrant. La sonda de solo lectura [46773759335](https://github.com/Bucaro-19/rankingsmashbros/actions/runs/46773759335), una consulta e IDs solamente, confirmó que la identidad vigente de start.gg coincide con la tanda entrante. No se supone que una fusión de perfiles sea la causa: solo está comprobado el cambio de asociación.

Python y PHP ahora permiten conciliar una asociación **exclusivamente de análisis** si la captura es estrictamente posterior a la última sincronización del entrant y a todos sus sets guardados, hay recibos de `analysis_context_batches` para esas filas del mismo evento fuente y temporada, y el evento no aparece en **ningún** `cut_events`. Sin esa procedencia, con un evento nacional, varios jugadores entrantes, relaciones estructurales incompatibles o una captura antigua, sigue fallando cerrado. No se cambian resultados, slots, games, puntos, mains ni instantáneas. La asociación y su fecha de sincronización se actualizan dentro de la misma transacción de importación; `audit_log.analysis_entrant_identity_reconciled` conserva los IDs anterior/nuevo, fechas y hash de origen. El informe añade el conteo `identityReconciliations`. Las nuevas capturas e importaciones mantienen los techos y no hacen llamadas adicionales a start.gg.

Un job terminal **no** se reintenta automáticamente. Recuperación desde Terminal de cPanel, después de publicar el código probado y con orden del dueño:

```sh
php ~/rankingsmashbros.com/ranking-worker.php --retry-analysis-job=209
# Solo si responde validated_no_writes y el plan corresponde a lo revisado:
php ~/rankingsmashbros.com/ranking-worker.php --retry-analysis-job=209 --apply
```

El primer comando valida sin escribir SQL. El segundo obtiene el mismo bloqueo que el worker, comprueba job/kind/error, hash del gzip, paquete, autorización vigente, migración 007, checkpoint y progreso, vuelve a simular, y registra `audit_log.analysis_import_retry` antes de reencolar **el mismo** job. No borra el sobre ni cambia la revisión confirmada. Conserva intentos, error y fechas anteriores hasta que arranque el worker normal. La CLI no acepta errores terminales distintos, jobs en otro estado, paquetes cambiados ni checkpoints incompatibles; no existe una operación HTTP nueva. Después, el cron de cinco minutos importa y confirma el checkpoint por su circuito habitual. Verificar job succeeded, avance y hash público antes de lanzar una captura normal. No sustituir esto por UPDATE manual ni reiniciar la cobertura.

Pruebas inventadas: dry-run sin mutaciones; conciliación y repetición sin duplicación; replay antiguo rechazado; prioridad nacional; ausencia de procedencia y fechas iguales/posteriores rechazadas; paridad Python/PHP tabla por tabla y auditoría; rollback de identidad/fecha/auditoría ante fallo posterior; recuperación de job con archivo/checkpoint originales; hash alterado, error diferente o worker ocupado impiden reencolar. Estado de CI y ejecución real en EN-CURSO.md.

## Fase 3: captura programada cada dos horas — propuesta del 6/nov/2026 GT

El cron propuesto `37 */2 * * *` programa hasta 12 ejecuciones al día al minuto 37 UTC. Conserva `smash-gt-publication`, `cancel-in-progress: false`, el límite de 30 minutos por ejecución, las dos tandas y la fecha de expiración. Los retrasos de GitHub pueden reducir la frecuencia real.

Con las 63 consultas y 56 páginas por ejecución observadas, cuatro disparos diarios equivalen a 252 consultas y 224 páginas. Doce equivaldrían a 756 consultas y 672 páginas si todos se ejecutan con esa carga. Estas cifras proyectan la muestra, no fijan el consumo real ni garantizan que las páginas contengan sets de temporada. Sigue vigente el límite de una solicitud por segundo.

Después de publicar, revisar las primeras tres ejecuciones programadas y la cola. Si aparecen 429, esperas hasta el límite o acumulación de trabajos, volver a `37 2,8,14,20 * * *` y sincronizar el texto del panel. La reversión conserva el avance confirmado. Mantener el cron del hosting de cinco minutos. La frecuencia de seis horas descrita abajo corresponde a la instalación inicial y sigue vigente en producción hasta publicar esta fase.

## Fase 2: medir avance útil — 2/nov/2026 GT

Pedido del dueño: retomar el plan de eficiencia. Implementación en `feat/rival-efficiency-metrics`, pendiente de CI/orden de publicación. Solo Python en Actions: no requiere PHP, migración, FTP ni assets_only. Se mantienen consulta, orden 3:1, cinco sets por página, dos tandas, techos, seis horas, ámbito 1687524/2026, expiración y canal firmado. No hay consultas nuevas a start.gg ni al receptor para observar; se aprovechan las respuestas que ya se obtenían.

El JSON del resumen conserva sus campos y añade `metrics.version=1`. Solo agregados de lista cerrada, nunca nombres, IDs de jugadores, fuente, credenciales, revisión o checkpoint. El nuevo `captureMetrics` que devuelve `capture_batch` es local: `package()` no lo transporta, no cambia `audit`, hashes, `stateVersion=1`, SQL ni el estado privado. El resumen Markdown explica las unidades.

| Campo en metrics | Significado en esta ejecución |
|---|---|
| batchesConfirmed | Tandas con entrega e inventario posterior exitosos. |
| playersAdvanced | Jugadores distintos con avance en esas tandas; no se cuenta dos veces al que aparece en ambas. |
| historiesCompleted | Objetivos que pasaron de incompleto a completo en esas tandas; cero no implica cero páginas. |
| pagesConfirmed | Suma del avance de nextPage confirmado. No incluye reintentos ni páginas de tandas fallidas. |
| sourceSetsSeen | Apariciones de sets fuente revisadas en las páginas de tandas confirmadas, antes de filtrar juego/fecha/pertenencia. |
| pagesWithoutSeasonSets | Páginas confirmadas sin sets admitidos por el filtro actual de temporada, juego, formato y vínculo. No demuestra inactividad. |
| seasonSetsInConfirmedBatches | Sets distintos por paquete confirmado, incluidos DQ/unknown. No son inserciones nuevas: pueden existir ya en SQL o repetirse en otra tanda. |
| competitiveSetsInConfirmedBatches | Subconjunto clasificado competitive por el normalizador vigente. Tampoco implica filas SQL nuevas ni resultados que cuenten en ranking. |
| gamesInConfirmedBatches | Games que el paquete conserva según sus reglas existentes; no se inventan cuando faltan. |
| captureAttempts | Intentos HTTP de captura incluidos reintentos y capturas fallidas; el queries exterior incluye también el roster. |

Tiempos monotónicos separados: `rosterSeconds`, `inventorySeconds`, `captureSeconds`, `packageSeconds`, `deliveryAndWaitSeconds` y `priorJobWaitSeconds`. Incluyen latencia y los fallos de su etapa. `importWaitSeconds` mide las llamadas existentes a Hosting.wait, tanto para tandas nuevas como trabajos anteriores; **ya está incluido** en entrega/espera o espera anterior y no debe sumarse otra vez. Incluye pausas, sondeos y latencia: no es el tiempo SQL real ni separa cola de ejecución. Sin medición local disponible es null, no cero inventado. No se añade instrumentación al servidor para obtener ese desglose.

Los conteos de avance solo se agregan después de la entrega y el inventario confirmatorio; una segunda tanda fallida conserva los de la primera. Si se pierde el inventario después de un commit, el resumen puede subcontar: no se presenta cero como prueba de que no hubo escritura. El siguiente run reanuda desde el checkpoint real y no repite páginas confirmadas. Los tiempos/intentos sí registran trabajo fallido. No se publica ETA ni se altera el porcentaje del panel.

### Línea de base anterior a estas métricas (solo lectura)

Logs normales revisados el 2/nov; todos `imported`, 343 inscritos/conocidos, cero identidades nuevas y omisiones sin vínculo cero:

| Run | Pendientes | Intentos API totales | Duración total |
|---|---:|---:|---:|
| [41364020166](https://github.com/Bucaro-19/rankingsmashbros/actions/runs/41364020166) | 165 | 63 | 594,475 s |
| [41424301026](https://github.com/Bucaro-19/rankingsmashbros/actions/runs/41424301026) | 165 | 63 | 405,739 s |
| [41540882313](https://github.com/Bucaro-19/rankingsmashbros/actions/runs/41540882313) | 165 | 63 | 453,468 s |

Estos resúmenes no tienen páginas/sets útiles ni desglose de tiempos. No se reconstruyen como cifras medidas a partir de consultas o de 343−165, ni se concluye que la cola o la API sea el cuello de botella por esos totales. No se ejecutó una captura productiva adicional para medir.

Después de autorizar la fusión, observar al menos tres ejecuciones normales con metrics.version=1. Comparar páginas confirmadas e historiales terminados, sets competitivos/games, páginas sin sets de temporada, intentos y captura frente a espera. Revisar fallos/429 y cola sin borrar estados. Solo entonces decidir fase 3 (más frecuencia) o estudiar fase 4 (lista ligera y detalle/cache por set+updatedAt, con orden/filtros de fuente comprobados). Sin aumentar por defecto el volumen, el evento, los permisos ni prometer todos los datos de start.gg. Revertir esta fase solo retira observaciones: el receptor y el checkpoint son iguales.

## Renovación del dueño — 27/oct/2026 GT

El dueño pidió continuar los historiales de Legends 7 para conservar el contexto de 2026 y consultarlo el próximo año. Se interpreta como renovación del mismo circuito de análisis y sus altas base ya autorizadas, **solo evento 1687524 / temporada 2026**, sin reiniciar checkpoint ni introducir otros eventos/temporadas. Nuevo tope fijo **2027-01-01T06:00:00Z = fin del 31/dic/2026 GT/SV**, sin argumento/variable que lo amplíe. Se mantiene cada seis horas, máximo dos tandas, 30 intentos/120 s por tanda y una petición/s. Receptor, worker, capturador y fecha mostrada en panel comparten ese plazo y sus pruebas comprueban la paridad. No cambia «Mi torneo»: pools/horarios de un torneo ya terminado no se reactivan.

El último run previo al vencimiento, **40241693908**, dejó **343 inscritos, 177 historiales pendientes**, 63 intentos y 558,503 s. Los runs posteriores siguen verdes pero responden **authorization_expired / 0 consultas** (confirmado 40605516240), no han estado capturando. SELECT de solo lectura 27/oct: **007 presente, 66 tandas / 270 marcas analysis_context_players de 2026, todos los 66 player_history succeeded, 4 cuts**. Las marcas no equivalen a historiales completos; la cobertura privada es quien determina pendientes.

La reanudación conserva nextPage, recibos, identidad, prioridad nacional y exclusión de mains/rankings. Los historiales terminados no se vuelven a consultar; «completo» significa paginación recorrida, no que start.gg registre todos los personajes o que un conocido ya tuviera historial completo. Tras terminar se obtiene already_imported y solo se revisa el roster/inventario mientras siga vigente la orden. No se amplían cuotas ni se reinicia a todos.

**Conservación:** el vencimiento detiene capturas, no borra SQL/checkpoints. Los datos quedan etiquetados con season_year/seasonYear **2026**, sin TTL de borrado en este circuito. En 2027 siguen como histórico: el lector actual selecciona la temporada del corte y no los mezcla automáticamente con un ranking 2027. Ofrecer historial multitemporada en la pantalla sería otra mejora; no se presenta este cambio de plazo como esa función ni como backup inmutable de toda la base. No capturar 2027 bajo esta autorización.

La variable estaba true. Despliegue seguro: pausar solo el interruptor antes de fusionar; comprobar que no haya jobs/capturas pendientes o ejecutándose, desplegar assets_only (aquí **sí hay cambio PHP**), volver a true y lanzar una ejecución normal. Nunca aplicar desde MySQL manualmente ni resetear la cola. Ver EN-CURSO.md para CI, publicación y primera tanda reanudada; no darlos por verificados hasta registrar resultados.


## Fase 1 publicada — 20/oct/2026

Rama feat/fair-rival-history-batches, desde main 0286a0e. La política vigente de capture_batch cambia solo el orden de páginas, no consulta, filtros, frecuencia, techo, paquete, checkpoint o receptor. No cambia la versión ni los campos del checkpoint; la corrección añade el contador de omisiones en audit/resumen, sin PHP nuevo o migración. PR #114 fusionado por orden del dueño, squash f3308c7. Primera verificación rechazada antes de la cola por analysis_unrelated_set; se pausó solo esta carga durante el diagnóstico. La corrección #115, squash 6140c12, se fusionó con la CI verde y se reactivó SMASH_RIVAL_SYNC_ENABLED=true. Verificación [39552600582](https://github.com/Bucaro-19/rankingsmashbros/actions/runs/39552600582) correcta: 328 inscritos, 24 nuevos incorporados, 253 historiales incompletos, 63 consultas y cinco referencias sin vínculo omitidas; cierre completo en EN-CURSO.md.

Tres turnos eligen al objetivo incompleto con nextPage más bajo (desempate por ID numérico), recalculado después de cada página exitosa; el cuarto se reserva para quienes **ya estaban parciales al comenzar la tanda**. Esa cola parte del más avanzado y rota dentro de la tanda antes de volver a darle otro turno al mismo. Así el historial largo heredado sigue avanzando aunque lleguen muchos nuevos; los nuevos parciales entran en esa reserva en la siguiente tanda. Si no hay parciales pendientes, el turno reservado se aprovecha con el orden normal. Los ya completos se omiten siempre. Los reintentos consumen intentos del presupuesto, no turnos de páginas exitosas.

Con 28 páginas exitosas y una sola raíz parcial larga, recibe siete turnos de reserva y quedan 21 para ponerse al día. Con varias raíces parciales la reserva rota, y no se promete que cada raíz reciba un turno en cada tanda: hay un máximo de 28 páginas y hasta 1000 objetivos. La política no es un cursor persistente global; la cola se reconstruye desde cobertura al comenzar cada tanda. No promete historial reciente en la primera página, disponibilidad de datos de 2026 ni finalización antes del torneo. El porcentaje del panel conserva su significado.

Activación realizada por orden del dueño con CI general/MySQL 8.0/MariaDB 10.11 verde, sin carga en curso. Cada ejecución comprueba inventario y trabajos pendientes antes de consultar historiales. Actions toma el capturador del checkout de main. **No hace falta FTP ni assets_only para este cambio, porque no cambia ningún archivo del hosting.** No ejecutar una importación manual como benchmark. No resetear checkpoint, recibos, variables o colas. Reversión: el capturador anterior puede leer exactamente el mismo stateVersion=1 y continuar desde los nextPage que se hayan confirmado.

Medición y pruebas inventadas en MEJORAS-CARGA-LEGENDS7.md, sección fase 1. Las métricas de rendimiento de la fase 2 (distintas del contador de omisiones de #115), el cron de dos horas (fase 3) y la captura ligera/detalle (fase 4) no están implementados ni activados aquí.


**Estado vigente 14/oct (orden posterior del dueño):** #102 fusionado/desplegado, altas de entidades aprobadas y constante en true; 007 aplicada según el dueño. El bloqueo de alcance mencionado abajo es histórico y queda resuelto. Corrección #103 fusionada y desplegada: cron habilitado y run 38606150069 verde con registrations_unavailable, una consulta y cero agregados. Evidencia completa en el primer bloque de EN-CURSO.md. No repetir migración ni pedir nuevamente autorización.

Entrega del 14/oct/2026. Sin pantalla, migración nueva, credenciales nuevas ni servicio adicional. No fusionar, desplegar o activar sin orden. No se ejecutó captura real ni escritura/consulta SQL productiva en esta tarea.

## Alcance y bloqueo de autorización

Destino autorizado: Legends 7, torneo 942547, Ultimate Singles **1687524**, `tournament/legends7`, El Salvador. Temporada 2026; expiración renovada por el dueño el 27/oct a **1/ene/2027 06:00 UTC**, fin del 31/dic/2026 en GT/SV (antes era 26/oct 06:00 UTC). El proceso no puede extender esa fecha por argumento. Otro evento requiere una nueva orden y actualizar la política fija en ambos extremos; el ID ya se recibe por variable para reutilizar el circuito.

El dueño autorizó `rival_context.py --apply` «solo en las tablas de la migración 007». Ese importador necesita además insertar las entidades ausentes en `players`, `tournaments`, `events`, `entrants`, `entrant_players`, `sets`, `set_slots`, `games` y `game_selections`; 007 tiene llaves foráneas hacia ellas. No sería posible registrar un jugador desconocido escribiendo exclusivamente las tres tablas de 007. **Pregunta pendiente en el chat:** autorizar esas inserciones necesarias, preservando todas las filas existentes, o mantener literalmente el alcance 007. Hasta respuesta expresa, `RC_ENTITY_INSERTS_AUTHORIZED=false` rechaza el inventario/importación automática. Las pruebas habilitan solo una copia temporal de la biblioteca, nunca la fuente productiva. No presentar esto como automatización activa.

La migración 007 se comprueba por versión **y por tablas InnoDB** antes de consultar historiales o crear trabajos. Sin ella: error `analysis_migration_required`, ejecución roja, sin escrituras SQL. No se aplica desde el workflow/receptor. Claude Code la aplica cuando lo ordene el dueño.

## Circuito

1. `.github/workflows/smash-rival-context.yml`: cron **02:37, 08:37, 14:37, 20:37 UTC** (20:37 del día anterior, 02:37, 08:37, 14:37 GT). Grupo `smash-gt-publication` compartido con el semanal/despliegue, sin cancelarlo. Solo repo original, main y `SMASH_RIVAL_SYNC_ENABLED=true`; apagado por defecto. Máximo 30 minutos.
2. `scripts/database/rival_automation.py` usa `collect.Client`. Una consulta combina identidad y primera página de inscritos. Vacío con total 0 significa **lista no disponible**, no cero personas; termina sin receptor, SQL, rutas alternativas, historiales ni sondeos de esquema. Si hay lista, verifica identidad y paginación completa (50 por página, 1000 personas como máximo).
3. Inventario privado firmado por el mismo canal HTTPS `ranking-sync.php`, HMAC existente, nonce, ventana temporal y sin redirecciones. Devuelve IDs ya conocidos en SQL, progreso privado y trabajo pendiente. No es endpoint público de análisis ni devuelve datos a visitantes.
4. `rival_history.capture_batch` y `rival_context.package` se reutilizan sin alterar su contrato/manual. Se capturan solo inscritos ausentes; un conocido ya tiene datos para análisis y no vuelve a consultar su historial. Un inscrito parcialmente cargado **sí se reanuda**, aunque ya exista su fila en players. No se recorren historiales de sus oponentes. La temporada se filtra por fecha del evento GT; el proveedor no garantiza filtro/orden por temporada, por lo que se completa la paginación.
5. Hasta **dos tandas** por ejecución; cada una ≤30 intentos HTTP incluidos reintentos, ≤120 s, una petición/s mediante Client. Habitualmente 28 páginas por tanda sin reintentos (se reservan tres intentos por consulta); cinco sets por página. No hay parámetro que suba estos límites. La lista tiene además su propio BudgetClient. Client limita a 60 inicios/minuto, bajo 80/min. Una consulta lenta que exceda el plazo hace descartar la tanda sin publicarla.
6. Paquete de análisis independiente, nunca paquete nacional. Transporte `application/vnd.smash.analysis+gzip`, límite existente 4 MiB comprimido/32 MiB JSON; este complemento se restringe además a **8 MiB descomprimidos, 150 sets, 1500 games y 3000 selecciones** por tanda. Solo raíces cuyo historial avanzó; se rechazan sets sin relación con ellas. `audit.seconds` se redondea al entero superior antes del hash canónico PHP/Python; el resumen conserva tiempo real fraccionario.
7. El receptor valida y pone `kind=player_history` en **sync_jobs existente**. No se añade tabla, migración o endpoint nuevo. El cron CLI ya instalado de `ranking-worker.php` consume el trabajo, con los mismos bloqueos del semanal. Actions solo tiene STARTGG_TOKEN y SMASH_SQL_SYNC_KEY; no MySQL, FTP, configuración de cPanel ni permisos para aplicar esquemas.
8. `rival-import.php` porta la semántica de `rival_context.load(..., apply=True)` a PHP porque el hosting no dispone del Python admitido por las herramientas. Simulación → transacción serializable InnoDB → paridad → recibo → repetición `already_imported`. Las pruebas comparan Python/PHP tabla por tabla. Inserta contexto ausente; conserva resultados, slots, games y selecciones preexistentes. Una corrección de identidad se rechaza. No escribe cuts, rankings, cut_events, cut_set_results, player_characters, elegibilidad, mains ni archivos públicos. También verifica vigencia antes del commit.
9. El runner espera hasta 600 s al cron por tanda. Si queda pendiente, falla rojo y la siguiente ejecución espera el mismo trabajo antes de capturar más. Hash de transporte deduplica entregas; hash de contenido de 007 deduplica importaciones. Capturas, listas y paquetes no se suben como artefactos, a caché de Actions, al repo ni por FTP.

## Reanudación, errores y privacidad

El estado compacto vive fuera de la web en `private-smash/analysis-context/1687524.json`, permisos 0600, directorio 0700, ≤2 MiB. Guarda lista verificable y cobertura (siguiente página, páginas totales, completo), no páginas históricas. Se comparan revisiones para impedir sobrescribir estado viejo o retroceder páginas. El avance solo se confirma después de importar todos los datos de esa tanda; las páginas ya importadas no se vuelven a pedir.

SQL y archivos no comparten transacción: antes de escribir SQL se deja un candidato privado atómico `.pending`. Después del commit, se renombra atómicamente a estado vigente. Si el worker muere tras el commit y antes del renombrado, el recibo permite completar el estado sin reconsultar start.gg ni perder los conteos originales. Trabajo `running` se recupera bajo bloqueo exclusivo del worker. Un error de importación revierte toda la tanda; anteriores tandas ya completas siguen válidas. Un fallo durante captura no envía un paquete parcial y conserva el checkpoint anterior: la siguiente ejecución puede repetir únicamente esa tanda no confirmada.

Se reintenta la **entrega idéntica** un máximo de tres veces ante pérdida de respuesta; errores permanentes de esquema/autorización no se reintentan. Un job fallido se detiene y exige revisión (`analysis_failed_job_requires_review`); no se borra/reinicia automáticamente. Busy/archivo privado transitorio conserva el reintento limitado del worker, sin afectar la política semanal. La expiración impide que un trabajo en cola se aplique fuera del plazo. El cron después del plazo termina sin consultas ni importaciones; no se borra el YAML ni se amplía autorización.

Los logs y GITHUB_STEP_SUMMARY solo tienen agregados y errores de lista cerrada, sin tags, IDs de jugadores, capturas, SQL, tokens, cuerpos o cabeceras. No hay consultas a start.gg por visita ni cambios de cuentas/premium. La respuesta firmada de inventario es privada/no-store y su lectura está acotada.

## Resumen por ejecución

- **Inscritos:** total de personas verificadas en la lista completa; desconocido si oculta.
- **Conocidos:** inscritos que ya estaban en players al primer inventario (pueden tener una tanda previa todavía incompleta).
- **Agregados:** nuevas identidades de inscritos insertadas por tandas completadas en esta ejecución; no incluye oponentes. Un inscrito puede tener historial pendiente aun después de crear su identidad.
- **Pendientes:** inscritos ausentes cuya paginación no terminó; no un conteo inventado de sets. Cero implica que cada objetivo terminó su recorrido, no que start.gg tenga todos los personajes registrados.
- **Consultas:** intentos HTTP reales de start.gg, incluidos roster/reintentos. No incluye mensajes al receptor ni las esperas del cron.
- **Tiempo:** duración total con receptor y esperas. Una configuración inválida también emite resumen con cero consultas y cantidades desconocidas.

Segunda ejecución sin nuevos inscritos: una consulta de lista (más paginación si supera 50) e inventario; `already_imported`, sin captura/importación adicional. Un nuevo inscrito se captura en la siguiente vuelta. La lista puede cambiar mientras se pagina: duplicados o total incoherente detienen sin importar, en vez de adivinar. No se refresca después el historial completo de un inscrito terminado: este encargo incorpora ausentes, no es un sincronizador permanente de correcciones/sets nuevos de todo el roster.

## Activación futura: solo con orden

1. Aclarar el permiso de inserciones de entidades base descrito arriba. Si se aprueba, cambiar la constante y su prueba/documentación antes de integrar. Si se mantiene 007 solamente, no activar este circuito y rediseñar su almacenamiento en otro encargo.
2. Claude Code aplica 007 con orden del dueño por el procedimiento habitual; no desde Actions. Confirmar CI y revisar PR. Fusionar/desplegar bibliotecas/receptor antes de activar cron, siempre con nueva orden.
3. Reutilizar los Secrets existentes, nunca pegarlos en comandos/chat. Configurar `SMASH_RIVAL_EVENT_ID=1687524`; habilitar `SMASH_RIVAL_SYNC_ENABLED=true` únicamente después de los puntos anteriores. El primer inventario comprueba la migración, no se confía solo en su confirmación verbal.
4. Para apagar futuras ejecuciones: `SMASH_RIVAL_SYNC_ENABLED=false`. Esto no cancela un run ya iniciado ni un trabajo ya aceptado; cancelar ese run explícitamente si se necesita una parada inmediata y revisar su estado antes de nueva orden.
5. Revisar resumen de Actions y fallo rojo si aparece. No publicar capturas ni imprimir config privada para diagnosticar. No reintentar jobs fallidos a ciegas. Tras 31/dic/2026 GT no se importará más bajo esta renovación, aunque la variable siga true.

No se cambiaron variables del repo, permisos de red, cron de cPanel o secretos en esta entrega. No se comprobó el estado productivo actual de 007 ni de la lista; los datos del 13/oct en LEGENDS7-ANALISIS.md siguen siendo observaciones históricas.

## Pruebas y medición

Datos enteramente inventados, base local aislada MariaDB **13.0.2**, PHP **8.5.3**, límite PHP **512M**. CI exige **MySQL 8.0 y MariaDB 10.11**, además de lint PHP 7.4/8.1. `test_rival_automation.py` tiene **21 pruebas**: lista oculta de una consulta, expiración sin consultas, evento no autorizado, configuración inválida, lista publicada una vez/repetición/nuevo inscrito, conocido sin captura, 60 páginas reanudadas 28+28+4, falta de 007 antes de crear trabajo, fallo de fuente sin paquete parcial, expiración en servidor, CAS/retroceso, interrupción tras commit, transacción revertida por error tardío y paridad tabla por tabla con Python. Las pruebas heredadas comprueban uso desde análisis, premium/gratis y mains/ranking intactos.

Tanda sintética densa: **140 sets, 1400 games, 2800 selecciones**, **28 consultas simuladas**; sobre completo **551042 bytes JSON**, aproximadamente **30 KB gzip**, worker **16777216 bytes (16 MiB) de pico**. Captura simulada + normalización + transporte/receptor + importación en local: **0,83–0,98 s**, sin espera ni latencia real de start.gg. No es una promesa de rendimiento productivo: las 28 consultas reales tienen como mínimo unos 28 s y el cron puede tardar varios minutos. Los techos comprobados siguen muy por debajo de 4 MiB/32 MiB y 512M.

Regresión local: 100 pruebas del pipeline; receptor semanal 18, herramienta manual 7, paquetes 14, carga semanal 13, catálogo 11, contexto de organizador 8 y contexto de games 9 correctas. Se actualizaron las copias temporales de bibliotecas en fixtures HTTP al añadir las dos dependencias privadas; no se relajaron sus aserciones. SHA-256 versionado de public.json intacto: `1e681141bf4d043319593effc3153f44a7ec38531deef8a427f76c2573a24df1`. CI y PR final: ver EN-CURSO.md.


## Historial sin vínculo verificable

La respuesta de player.sets puede incluir sets donde los dos jugadores registrados difieren de la raíz solicitada (observado el 20/oct en cinco registros, sin inferir por qué). capture_batch solo conserva un set de una página si los participantes ya recibidos incluyen a su raíz; también filtra páginas en caché sin volver a consultarlas. No se asigna por tag ni se supone que otro ID sea un alias. La validación del receptor analysis_unrelated_set sigue intacta para rechazar paquetes ajenos antes de encolarlos.

Las apariciones omitidas se cuentan en audit.unlinkedSetsSkipped. El resumen de Actions añade unlinkedSetsSkipped y una línea agregada en STEP_SUMMARY, acumulados únicamente tras confirmar la tanda. No son nombres/IDs ni un listado de partidas, y no es un conteo de sets válidos de ranking. La cobertura avanza al haber procesado la página de la fuente, incluso si ninguna fila tiene un vínculo demostrable; complete no certifica historial sin huecos. No se guarda una relación que no existe, ni se fabrican resultados o identidades. El contador no representa una corrección en start.gg o un intento de volver a consultar esas filas después.
