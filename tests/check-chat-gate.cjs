const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,process.argv[2]||'..','chat.html'),'utf8');
const code=html.slice(html.indexOf('function renderChatGate(kind)'),html.indexOf("$('chat-gate-retry').onclick"));
const nodes={},get=id=>nodes[id]??={hidden:true,textContent:''};
const ctx={widgetMode:true,document:{documentElement:{dataset:{}}},$:get};
vm.createContext(ctx);vm.runInContext(code,ctx);
const gate=()=>get('chat-gate'),state=()=>ctx.document.documentElement.dataset.chatState;
for(const [kind,title,expected,member,help,retry] of [
 ['pending','Accès membre non activé','blocked',true,true,false],
 ['unconfirmed','Adresse e-mail à confirmer','blocked',true,true,false],
 ['suspended','Compte suspendu','blocked',false,true,false],
 ['unavailable','Tchat temporairement indisponible','unavailable',false,true,true],
 ['empty','La conversation commence ici','empty',false,false,false],
]){
 ctx.renderChatGate(kind);assert.equal(gate().hidden,false);assert.equal(state(),expected);assert.equal(get('chat-gate-title').textContent,title);assert.ok(get('chat-gate-copy').textContent.length>15);assert.equal(!get('chat-gate-member').hidden,member);assert.equal(!get('chat-gate-help').hidden,help);assert.equal(!get('chat-gate-retry').hidden,retry);
}
for(const mode of ['visitor','conversation','loading']){ctx.renderChatGate(mode);assert.equal(gate().hidden,true);assert.equal(state(),mode);}
assert.match(html, /id="widgetLogin"[\s\S]*?Se connecter[\s\S]*?href="\.\/chat\.html#inscription"[^>]*>Créer un compte/);
assert.match(html, /renderChatGate\(b.data===true\?'suspended':m.error\|\|b.error\?'unavailable'/);
assert.match(html, /renderChatGate\(allNodes.length\?'conversation':'empty'\)/);
console.log('8 états du tchat et liens de récupération vérifiés');
