from pathlib import Path
import base64, json, re, subprocess, sys
p=Path(__file__).resolve().parents[1]
chat=(p/'chat.html').read_text()
css=(p/'assets/feu-givre.css').read_text()
idx=(p/'index.html').read_text()
test=(p/'tests/chat-v9-smoke.mjs').read_text()
stub=re.search(r"body: memberMode \? `(.*?)` : `(.*?)`",test,re.S)
assert stub
# Exact app source; only adapt environment for the offline, sandboxed preview.
chat=chat.replace('<link rel="stylesheet" href="./assets/feu-givre.css">','<style>'+css+'</style>')
member_css=p/'assets/member-dashboard.css'
if member_css.exists():
    chat=chat.replace('<link rel="stylesheet" href="./assets/member-dashboard.css">','<style>'+member_css.read_text()+'</style>')
chat=chat.replace('<meta charset="utf-8">','<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">')
chat=re.sub(r'new URLSearchParams\(location.search\).get\((?:"widget"|\'widget\')\)===["\']1["\']&&window.parent!==window','window.parent!==window',chat)
assert 'new URLSearchParams(location.search).get' not in chat
chat=chat.replace("'dragon-chat-close',location.origin","'dragon-chat-close','*'").replace("'dragon-chat-ready',location.origin","'dragon-chat-ready','*'")
setup="""
const mode = '__MODE__';
// The smoke test keeps its service double in Node. The portable preview has
// no Node bridge and remains sandboxed: provide the same interface in memory
// inside each new iframe. Closing/changing scenario intentionally resets it.
const demoRows=[{id:1,author_id:'other',body:'Bonjour clan',created_at:'2026-12-15T00:00:00Z'}];
window.readSmokeMessages=async()=>[...demoRows].reverse();
window.writeSmokeMessage=async body=>{
 demoRows.push({id:demoRows.length+1,author_id:'member',body,created_at:new Date().toISOString()});
};
window.fetch=async input=>{
 if(String(input)==='./chat-config.json' && mode!=='error')return {ok:true,json:async()=>({url:'https://chat-smoke.invalid',publishableKey:'test-key'})};
 return {ok:false};
};
document.addEventListener('click',event=>{
 const link=event.target.closest('a');
 if(link){event.preventDefault();if(link.closest('#widgetLogin'))window.parent.postMessage('preview-member','*');}
});
"""
def make(mode):
    stub_code=(stub.group(1) if mode=='member' else stub.group(2)).replace('export function createClient','function createClient')
    c=chat.replace("import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';",setup.replace('__MODE__',mode)+stub_code)
    assert 'import {createClient}' not in c and "https://cdn.jsdelivr.net" not in c
    return c
launcher_css=re.search(r'#dragon-chat\{.*?@media\(prefers-reduced-motion:no-preference\)\{.*?\}\s*(?=</style>)',idx,re.S).group(0)
launcher_markup=re.search(r'<aside id="dragon-chat".*?</aside>',idx,re.S).group(0)
crest='data:image/svg+xml;base64,'+base64.b64encode((p/'assets/dragon-crest.svg').read_bytes()).decode()
launcher_markup=launcher_markup.replace('./assets/dragon-crest.svg',crest).replace('id="dragon-chat-frame"','id="dragon-chat-frame" sandbox="allow-scripts allow-forms"')
launcher_script=re.search(r"\(\(\)=>\{const toggle=document.getElementById\('dragon-chat-toggle'\).*?\}\)\(\);",idx,re.S).group(0)
launcher_script=launcher_script.replace("if(!frame.hasAttribute('src'))","if(!frame.hasAttribute('srcdoc'))").replace("!frame.hasAttribute('src'))frame.src='./chat.html?widget=1'","!frame.hasAttribute('srcdoc'))frame.srcdoc=pages[mode]").replace("frame.removeAttribute('src')","frame.removeAttribute('srcdoc')").replace("e.origin!==location.origin","e.origin!=='null'").replace("else if(e.data==='dragon-chat-close'","else if(e.data==='preview-member'){document.getElementById('mode').value='member';changeMode('member')}else if(e.data==='dragon-chat-close'")
assert "frame.src='./chat.html" not in launcher_script
pages=json.dumps({mode:make(mode) for mode in ('member','visitor','error')},ensure_ascii=False).replace('<','\\u003c')
outer='''<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src about:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>Les Dragonnières — test hors ligne V9</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#ecf4fa;color:#172b45;font:16px system-ui,sans-serif}main{max-width:780px;padding:clamp(20px,5vw,54px) 20px;margin:auto}h1{font-size:clamp(29px,6vw,52px);line-height:1.04;letter-spacing:-.04em;margin:12px 0 16px}p{line-height:1.55}.eyebrow{font-weight:700;color:#91532b}label{display:block;font-weight:650;margin-bottom:8px}select{font:inherit;padding:12px;border:1px solid #769cc0;border-radius:10px;background:white;color:#172b45;max-width:100%}.notice{border-left:3px solid #b92545;background:white;padding:12px 16px;margin:20px 0;border-radius:0 12px 12px 0}.card{padding:18px;border:1px solid #b6cce2;background:#fff;border-radius:14px;max-width:500px}.small{font-size:13px;color:#52647a}
''' + launcher_css + '''</style></head><body><main><div class="eyebrow">LES DRAGONNIÈRES · FEU &amp; GIVRE</div><h1>Aperçu interactif du tchat V9</h1><p>Le tchat en bas à droite reprend le code et les styles de la branche V9. Choisis un scénario et ouvre la bulle.</p><div class="card"><label for="mode">Scénario de démonstration</label><select id="mode"><option value="member">Membre — essai d'envoi</option><option value="visitor">Visiteur — sans connexion</option><option value="error">Service indisponible</option></select><p class="small">Tu peux écrire, envoyer, fermer, rouvrir et changer de largeur. Les messages sont fictifs et se réinitialisent à la fermeture.</p></div><p class="notice"><b>Environnement hors ligne.</b> Aucun compte réel, aucune connexion à Supabase, aucune publication. La page autour de la bulle est uniquement un support de test, pas le futur site.</p><p class="small">Référence du code : SOURCE_COMMIT.</p></main>'''+launcher_markup+'''<script>
const pages='''+pages+''';let mode='member';
function changeMode(value){mode=value;const frame=document.getElementById('dragon-chat-frame');if(!document.getElementById('dragon-chat-panel').hidden){frame.classList.remove('chat-ready');frame.srcdoc=pages[mode]}}
document.getElementById('mode').addEventListener('change',e=>changeMode(e.target.value));
'''+launcher_script+'''</script></body></html>'''
commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=p,text=True).strip()
Path(sys.argv[1]).write_text(outer.replace('SOURCE_COMMIT',commit),encoding='utf-8')
