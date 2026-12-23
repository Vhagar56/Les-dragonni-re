# Liaison directe Supabase → Cloudflare (proposition isolée)

GitHub conserve la collecte officielle et la sauvegarde. Après confirmation du relevé dans Supabase, une notification asynchrone authentifiée déclenche un Worker Cloudflare. La notification ne transporte que le type de relevé ; le Worker relit la donnée publique confirmée. Aucun jeton Cloudflare dans GitHub.

Le Worker doit refuser les requêtes non authentifiées, limiter les types à full/war, vérifier la fraîcheur, réserver atomiquement chaque tentative via le compteur SQL existant (450/jour UTC), puis écrire dans KV via binding. Les secrets du webhook et du serveur restent dans les coffres respectifs, jamais dans le dépôt. Sérialiser les écritures et refuser les versions anciennes. Une notification perdue doit être récupérable par une réconciliation périodique bornée, sans boucle de retries. Une panne ne doit pas annuler la sauvegarde Git.

Prévision nominale : 192 écritures guerre seules + 96 relevés complets × 2 = 384 écritures/jour. Le plafond de 450 est partagé avec la réconciliation. Vérifier également les autres usages KV du compte, les lectures et le trafic Supabase. Ne pas promettre une disponibilité illimitée.

Recette obligatoire : authentification invalide, notification dupliquée ou désordonnée, concurrence, compteur indisponible ou épuisé, KV indisponible, reprise après notification perdue, absence de fuite de secrets. Tester sur données synthétiques et namespace preview. Aucun changement de production ni installation de webhook avant validation.
