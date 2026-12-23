# Recette future — jamais exécuter sur production sans validation
## Préconditions / contrôle des frais
1. Confirmer le compte Workers **Free**, quotas de Workers, DO SQLite, KV, Supabase et activité totale; aucune souscription. La recette doit exclusivement utiliser une namespace KV de test et un DO de test distincts. Aucune configuration Pages de production, Worker dragonniere-sync, .github/workflows/main.yml, main ni branche intégration existante à modifier.
2. Préparer un petit dossier Worker isolé contenant backend/kv-ordered-worker.mjs, backend/kv-ordered-notification-handler.mjs, backend/kv-webhook-ordered.mjs, backend/kv-ordered-durable-object.mjs, backend/kv-ordered-writer.mjs et backend/kv-budget-adapter.mjs. Installer Wrangler seulement si autorisé; commencer par wrangler dev --local. Tester le véritable runtime local avec un backend simulé et budget fictif; jamais un vrai secret de production.
3. En recette réelle, utiliser un projet/source Supabase isolé en Free avec la table publique et le SQL de budget existants (jeux de données exclusivement fictifs). Vérifier grants / RLS. Le secret de service (uniquement utilisé pour le RPC de réservation) et la clé publishable du projet isolé vont dans les secrets Cloudflare, jamais le dépôt ou le navigateur. Identifiants de test uniquement.

## Configuration minimale (modèle de recette à remplir, pas exécutable avec placeholder)
```jsonc
{
  "name": "dragonniere-kv-order-recette",
  "main": "backend/kv-ordered-worker.mjs",
  "compatibility_date": "2026-12-23",
  "workers_dev": true,
  "durable_objects": {
    "bindings": [{"name": "CLAN_KV_PUBLISHER", "class_name": "ClanKvPublisher"}]
  },
  "migrations": [{"tag": "v1", "new_sqlite_classes": ["ClanKvPublisher"]}],
  "kv_namespaces": [{"binding": "CLAN_PUBLIC_KV", "id": "<NAMESPACE_KV_RECETTE_VIERGE>"}],
  "vars": {"SUPABASE_URL": "https://<PROJET_SUPABASE_RECETTE>.supabase.co", "BOOTSTRAP_ENABLED": "false"},
  "observability": {"enabled": true, "traces": {"enabled": true}}
}
```
Pas de domaine/route de production. Vérifier la disponibilité des paramètres dans la version Wrangler sélectionnée. Ne pas enregistrer un exemple de secret réel.
- wrangler secret put SUPABASE_PUBLISHABLE_KEY (clé lecture publique du projet isolé)
- wrangler secret put SUPABASE_SERVICE_ROLE_KEY (uniquement réservation SQL; jamais dans Pages)
- wrangler secret put NOTIFY_TOKEN (secret aléatoire 32+ caractères, canal asynchrone serveur à serveur)
- BOOTSTRAP_TOKEN séparé, aléatoire, 32+ caractères; BOOTSTRAP_ENABLED=true uniquement pour l'initialisation interne. Les saisir directement dans le gestionnaire de secrets; ni historiques de terminal ni messages. Ne pas afficher les tokens ni les payloads dans les journaux.

## Recette
- Avant initialisation, prouver que les deux clés sont vierges, que cette namespace est propre et sans autre écrivain. POST /internal/bootstrap/war et /internal/bootstrap/full avec Authorization Bearer BOOTSTRAP_TOKEN (204; 409 si déjà occupée). Répéter en vérifiant que le curseur n'est jamais réinitialisé; remettre BOOTSTRAP_ENABLED=false et retirer BOOTSTRAP_TOKEN, confirmer 404. Aucun autre chemin de bootstrap/reset.
- Une notification POST /notify/war ou /notify/full avec Authorization Bearer NOTIFY_TOKEN ne transmet pas de donnée. Le Worker lit la seule colonne publique confirmée en RLS, puis utilise le DO correspondant et le budget SQL partagé. Réponse 204 = publiée/identique; 503 = non confirmée (ne pas lancer des retries en boucle); 401/404/405 refus.
- Exécuter le scénario concurrent ancien/nouveau, dupliqué, ordre inverse, cache KV décalé, redémarrage DO, réponse KV interrompue, budget épuisé/panne, données périmées, mauvais secret, notification perdue puis réconciliation. Inspecter le dernier état réel et le compteur SQL (aucun dépassement, pas d'écriture après refus). Contrôler qu'une panne d'écriture ambiguë ne permet jamais d'écraser une version plus récente.
- Public : créer seulement un déploiement **preview** Pages dédié avec binding CLAN_PUBLIC_KV vers cette même namespace de recette; réutiliser à l'identique functions/api/clan-live/[kind].js et backend/kv-public-edge.mjs ainsi que assets/clan-live.js de ChatGPT. Le Worker notification n'expose aucune route lecture, et ne doit couvrir aucun /data/*.json. Les tests de lecture/statique 429/503/coupure de service doivent être rejoués dans cette preview. Vérifier la version Mac déjà approuvée et les autres navigateurs. La production reste inchangée.
- Réconciliation : conserver la périodicité 5/15 min collecteur. Le handler scheduled lit uniquement les deux métadonnées des versions confirmées, puis récupère au plus une fois chacun des relevés nouveaux vus par le curseur. Il vérifie un éventuel pending via lecture KV exacte, jamais un second put incertain. Le réglage Cron de recette 1-59/5 * * * * (cinq minutes, décalé des jobs) est à valider avant activation. Mesurer l'egress réel avant activation (les doubles lectures intégrales coûtent potentiellement trop). Aucun cron n'est configuré en production ni en recette distante; le test appelle l'événement scheduled local. Vérifier les quotas avant d'en installer un. L'ancien secours Git perdure et le lecteur cesse d'afficher EN LIVE au-delà de sa fenêtre de fraîcheur.
- Si pending reste non-confirmé après la propagation normale, signaler un incident, laisser le writer suspendu et utiliser le secours (pas de reset). Si nécessaire préparer une nouvelle namespace/DO isolée avec jeu complet actuel confirmé, tester et valider avant bascule. L'ancienne écriture ne peut alors atteindre la nouvelle namespace. Ne jamais republier un score ancien pour rétablir les lectures.

## Mise en ligne éventuelle, distincte de la recette
Vérifier sur main la version exacte, les fichiers de données et les changements de tchat indépendants. Sauvegarder les plus récents documents et deltas d'archives ; ne jamais écraser avec des JSON Git obsolètes. Ne pas merger toute la branche de synchronisation 50 commits à l'aveugle. Soumettre le changement ciblé et les validations à Dan. Désactiver l'ancien chemin KV direct REST GitHub, attendre la fin de tout put en cours (sans désactiver la collecte / sauvegarde officielle), vérifier le namespace neuf et le curseur. Ne configurer le webhook réel, puis le binding lecture public, qu'après validation du bootstrap complet et des cycles guerre/full successifs. Prévoir retour immédiat au secours statique **indépendant** en cas de problème, conserver les saves et ne pas supprimer la source Supabase/namespace/curseurs. Toute bascule/activation production exige validation explicite.

