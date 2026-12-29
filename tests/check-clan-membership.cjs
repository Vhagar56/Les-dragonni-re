const fs = require("node:fs");
const {spawnSync} = require("node:child_process");
const assert = require("node:assert/strict");

const chat = fs.readFileSync("chat.html", "utf8");
const index = fs.readFileSync("index.html", "utf8");
const edge = fs.readFileSync("supabase/functions/clan-membership/index.ts", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261213200000_clan_auto_membership.sql", "utf8");
const workflow = fs.readFileSync(".github/workflows/reconcile-clan-access.yml", "utf8");

assert.match(chat, /id="signupForm"/, "Le formulaire de création de compte doit exister.");
assert.match(chat, /id="joinRequest"/, "La zone de suivi de vérification doit exister.");
assert.match(chat, /id="retryTagCheck"/, "Un bouton de nouvelle tentative doit exister.");
assert.match(chat, /id="correctTagForm" hidden/, "Correction réservée aux comptes éligibles, jamais un deuxième compte.");
assert.match(chat,/pattern="\[0289PYLQGRJCUV\]\{3,15\}"/);
assert.doesNotMatch(chat,/#ABC123/);
assert.match(chat,/shouldCreateUser:false/);
assert.match(chat, /functions\.invoke\('clan-membership'/, "Le navigateur doit appeler l'Edge Function.");
assert.match(index, /chat\.html#inscription/, "L'accueil doit proposer l'inscription.");
assert.doesNotMatch(chat + index, /SUPABASE_SERVICE_ROLE_KEY/, "La clé service_role ne doit jamais être exposée au navigateur.");

const moduleScript = chat.match(/<script type="module">([\s\S]*?)<\/script>/);
assert.ok(moduleScript, "Le script principal de l'espace membre doit exister.");
const moduleCheck=spawnSync(process.execPath,['--input-type=module','--check'],{input:moduleScript[1],encoding:'utf8'});
assert.ifError(moduleCheck.error);
assert.equal(moduleCheck.status,0,moduleCheck.stderr||"Le JavaScript de l'espace membre doit être syntaxiquement valide.");

assert.match(edge, /email_confirmed_at/, "L'e-mail doit être confirmé avant activation.");
const guarded=fs.readFileSync("backend/clan-membership-correction-candidate.sql","utf8");
assert.match(guarded,/existing\.manual_override or existing\.status=\x27refused\x27/);
assert.match(guarded,/status=\x27refused\x27\) then return \x27tag_refused\x27/);
assert.match(guarded,/revoke all[\s\S]*from public, anon, authenticated/i);
assert.match(guarded,/grant execute[\s\S]*to service_role/i);
assert.match(chat, /manual_override:true/, "Toute décision admin, acceptation ou refus, reste prioritaire.");
assert.match(edge, /ROSTER_URL/, "La validation doit utiliser la liste synchronisée du clan.");
assert.match(guarded, /interval '7 days'/, "Le délai de grâce doit être de sept jours.");
assert.match(guarded,/case when p_in_clan then \x27accepted\x27 else \x27pending\x27 end/);
assert.match(edge, /Date\.now\(\)-updatedAt>4\*60\*60\*1000/, "Un roster trop ancien ne doit pas déclencher de décisions.");
assert.match(migration, /chat_access_requests_tag_active_unique/, "Un tag ne doit pas être lié à plusieurs demandes actives.");
assert.match(migration, /grant update on public\.chat_access_requests to authenticated/i, "Les décisions administrateur doivent être possibles.");
assert.match(workflow, /SUPABASE_SERVICE_ROLE_KEY/, "Le contrôle planifié doit utiliser un secret GitHub.");
assert.match(workflow, /17 \* \* \* \*/, "Le contrôle doit être planifié chaque heure.");

console.log("Contrôles inscription Dragonnière : OK");

assert.match(edge, /function getJwtRole\(token: string\)/, "Le rôle du JWT validé par la passerelle doit être identifié.");
assert.match(edge, /getJwtRole\(token\) === "service_role"/, "Le contrôle planifié doit reconnaître le rôle service_role sans le traiter comme un utilisateur Auth.");
