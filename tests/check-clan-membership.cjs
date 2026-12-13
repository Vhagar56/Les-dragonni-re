const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const chat = fs.readFileSync("chat.html", "utf8");
const index = fs.readFileSync("index.html", "utf8");
const edge = fs.readFileSync("supabase/functions/clan-membership/index.ts", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261213200000_clan_auto_membership.sql", "utf8");
const workflow = fs.readFileSync(".github/workflows/reconcile-clan-access.yml", "utf8");

assert.match(chat, /id="signupForm"/, "Le formulaire de création de compte doit exister.");
assert.match(chat, /id="joinRequest"/, "La zone de suivi de vérification doit exister.");
assert.match(chat, /id="retryTagCheck"/, "Un bouton de nouvelle tentative doit exister.");
assert.doesNotMatch(chat, /id="joinRequestForm"/, "Aucun second formulaire ne doit redemander le tag.");
assert.match(chat, /functions\.invoke\('clan-membership'/, "Le navigateur doit appeler l'Edge Function.");
assert.match(index, /chat\.html#inscription/, "L'accueil doit proposer l'inscription.");
assert.doesNotMatch(chat + index, /SUPABASE_SERVICE_ROLE_KEY/, "La clé service_role ne doit jamais être exposée au navigateur.");

const moduleScript = chat.match(/<script type="module">([\s\S]*?)<\/script>/);
assert.ok(moduleScript, "Le script principal de l'espace membre doit exister.");
const browserCode = moduleScript[1].replace(/^import\s+\{[^}]+\}\s+from\s+[^;]+;\s*/m, "");
assert.doesNotThrow(() => new vm.Script(`(async () => {\n${browserCode}\n})()`), "Le JavaScript de l'espace membre doit être syntaxiquement valide.");

assert.match(edge, /email_confirmed_at/, "L'e-mail doit être confirmé avant activation.");
assert.match(edge, /existing\?\.manual_override/, "Une décision manuelle ne doit pas être contournée.");
assert.match(edge, /status: "manual_review"/, "Une demande tranchée manuellement reste sous contrôle admin.");
assert.match(edge, /status: "tag_refused"/, "Un refus bloque aussi le même tag depuis un autre compte.");
assert.match(edge, /eq\("status", "refused"\)/, "L'historique des refus est contrôlé avant l'acceptation automatique.");
assert.match(chat, /manual_override:true/, "Toute décision admin, acceptation ou refus, reste prioritaire.");
assert.match(edge, /ROSTER_URL/, "La validation doit utiliser la liste synchronisée du clan.");
assert.match(edge, /GRACE_DAYS = 7/, "Le délai de grâce doit être de sept jours.");
assert.match(edge, /status: clanMember \? "accepted" : "pending"/, "Seul un tag présent dans le clan est accepté automatiquement.");
assert.match(edge, /Date\.now\(\) - updatedAt > 4 \* 60 \* 60 \* 1000/, "Un roster trop ancien ne doit pas déclencher de décisions.");
assert.match(migration, /chat_access_requests_tag_active_unique/, "Un tag ne doit pas être lié à plusieurs demandes actives.");
assert.match(migration, /grant update on public\.chat_access_requests to authenticated/i, "Les décisions administrateur doivent être possibles.");
assert.match(workflow, /SUPABASE_SERVICE_ROLE_KEY/, "Le contrôle planifié doit utiliser un secret GitHub.");
assert.match(workflow, /17 \* \* \* \*/, "Le contrôle doit être planifié chaque heure.");

console.log("Contrôles inscription Dragonnière : OK");

assert.match(edge, /function getJwtRole\(token: string\)/, "Le rôle du JWT validé par la passerelle doit être identifié.");
assert.match(edge, /getJwtRole\(token\) === "service_role"/, "Le contrôle planifié doit reconnaître le rôle service_role sans le traiter comme un utilisateur Auth.");
