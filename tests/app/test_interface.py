import json, sys, subprocess, time, os
from playwright.sync_api import sync_playwright
ROOT='/home/claude/astreintes'
data=open('/tmp/mockdata.json').read()
mock=open(ROOT+'/tests/app/mock-api.js').read()
srv=subprocess.Popen(['python3','-m','http.server','8765','-d',ROOT],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
uids={r.split('|')[1]:r.split('|')[0] for r in sys.argv[1:]}
erreurs=[]
def page_pour(b, qui, w=1200):
    pg=b.new_page(viewport={'width':w,'height':900}, timezone_id='Europe/Paris', locale='fr-FR', accept_downloads=True)
    pg.clock.install(time="2027-01-13T10:00:00+01:00")
    pg.on('pageerror', lambda e: erreurs.append(f'[{qui}] {e}'))
    pg.on('console', lambda m: erreurs.append(f'[{qui}] {m.text}') if m.type=='error' else None)
    pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
    pg.route('**/cdn.jsdelivr.net/**', lambda r: r.fulfill(status=200, body='window.supabase={}', content_type='application/javascript'))
    pg.add_init_script(f"window.__MOCK_DATA__={data};window.__MOCK_UID__='{uids[qui]}';"+mock)
    return pg
def shot(pg,n): pg.wait_for_timeout(250); pg.screenshot(path=f'/tmp/app_{n}.png', full_page=True)
with sync_playwright() as p:
    b=p.chromium.launch()
    pg=page_pour(b,'Admin'); pg.goto('http://localhost:8765/index.html'); pg.wait_for_selector('.carte'); shot(pg,'1_accueil')
    print('accueil:', pg.inner_text('#vue')[:300].replace('\n',' | '))
    pg.click('a.carte'); pg.wait_for_selector('.row'); shot(pg,'2_semaine')
    print('semaine kpi:', pg.inner_text('.kpis').replace('\n',' '))
    # ajout d'une sortie qui chevauche -> erreur
    pg.click('#ajout'); pg.fill('#dep','2027-01-12T02:00'); pg.fill('#ret','2027-01-12T03:00'); pg.click('#fs button[type=submit]'); pg.wait_for_timeout(200)
    print('toast chevauchement:', pg.inner_text('#toast'))
    pg.fill('#dep','2027-01-09T10:00'); pg.fill('#ret','2027-01-09T12:00'); pg.select_option('#type', label='Pollution'); pg.fill('#motif','Test ajout'); pg.click('#fs button[type=submit]'); pg.wait_for_selector('.row')
    pg.click('#ajout'); pg.fill('#dep','2027-01-10T08:00'); pg.fill('#ret','2027-01-10T09:00'); pg.click('#fs button[type=submit]'); pg.wait_for_timeout(300)
    print('après ajouts:', pg.inner_text('.kpis').replace('\n',' '), '| week-end:', pg.inner_text('.row >> nth=0').replace('\n',' '))
    pg.click('#valider'); pg.click('#valider'); pg.wait_for_timeout(300); shot(pg,'3_validee')
    print('validée:', pg.inner_text('h1'))
    pg.goto('http://localhost:8765/index.html#/planning'); pg.wait_for_selector('select[data-s]'); shot(pg,'4_planning')
    sel=pg.locator('select[data-s="2027-01-22"]'); sel.select_option(index=2); pg.wait_for_timeout(300); print('planning toast:', pg.inner_text('#toast'), '| état:', pg.inner_text('tbody tr:has(select[data-s="2027-01-22"])').replace('\n',' '))
    pg.goto('http://localhost:8765/index.html#/bilans?a=2027'); pg.wait_for_selector('.kpis'); shot(pg,'5_bilans')
    print('bilans:', pg.inner_text('.kpis').replace('\n',' '))
    with pg.expect_download() as dl: pg.click('#csv')
    path=dl.value.path(); print('csv:', open(path,encoding='utf-8-sig').read()[:300])
    for v in ['admin/personnes','admin/horaires','admin/regles','admin/feries','admin/referentiels']:
        pg.goto('http://localhost:8765/index.html#/'+v); pg.wait_for_timeout(300); shot(pg,'6_'+v.replace('/','_'))
    pg.goto('http://localhost:8765/index.html#/admin/personnes'); pg.wait_for_timeout(300); pg.click('tr[data-id] >> nth=3'); pg.wait_for_selector('#fp'); pg.fill('#nom','DUPONT'); pg.click('#fp button[type=submit]'); pg.wait_for_timeout(400); print('personne:', pg.inner_text('#toast'))
    pg.goto('http://localhost:8765/index.html#/admin/regles'); pg.wait_for_selector('#fr'); pg.fill('[data-k=reposCompensateurHeures]','12'); pg.fill('#de','2027-02-01'); pg.click('#fr button'); pg.wait_for_timeout(300); print('règles:', pg.inner_text('tbody').replace('\n',' | ')[:200])
    # mobile
    m=page_pour(b,'Admin',390); m.goto('http://localhost:8765/index.html'); m.wait_for_selector('.carte'); m.click('a.carte'); m.wait_for_selector('.row'); shot(m,'7_mobile_semaine')
    # agent
    a=page_pour(b,'Bruno',390); a.goto('http://localhost:8765/index.html'); a.wait_for_selector('#nav a'); print('nav agent:', a.inner_text('#nav').replace('\n',' '))
    a.goto('http://localhost:8765/index.html#/mes'); a.wait_for_timeout(300); shot(a,'8_agent_mes')
    b.close()
srv.terminate()
print('ERREURS:', erreurs or 'aucune')
