# Synchronisation des données publiques V9

## Architecture et objectifs
- Guerre classique et score courant : cycle planifié toutes les 5 minutes (relevé officiel seulement).
- Effectif, trophées, statistiques, journal officiel, CWL, historique et distinction : cycle complet toutes les 15 minutes.
- Quatre cycles complets par jour sauvegardent également les trois JSON historiques dans Git. Les autres cycles ne créent aucun commit et ne déclenchent pas Cloudflare Pages.
- L'horaire GitHub Actions est un objectif, pas une garantie : ses exécutions peuvent être retardées. La page ouverte vérifie le relevé toutes les 5 minutes et charge le gros relevé seulement si sa version change ou après 15 minutes.
- Deux documents dans une ligne RLS publique en lecture seule : `full` (les trois JSON atomiques) et `war` (état, dates, version du relevé complet et delta d'archives). Aucune donnée des comptes, du tchat, des rôles ou des profils privés n'est copiée. Le secret serveur existant est utilisé uniquement dans le job de synchronisation autorisé sur main.
- La lecture publique confirme toute écriture. Si elle échoue, l'automatisation échoue explicitement. Les archives intermédiaires sont fusionnées avant tout recalcul complet ; les attaques déjà observées et les titres officiels ne peuvent pas disparaître. Pas de repli sur Git pour écraser la base en cas d'erreur de lecture.
- L'interface conserve le dernier relevé valide de la session ; une nouvelle session peut utiliser les JSON statiques de secours (date réelle visible, retard signalé). Pas d'indicateur EN LIVE si le relevé de guerre rapide est âgé de plus de 15 minutes ou indisponible. Aucun changement de thème, d'accès membre ou de table existante.

## Recette préalable (sans écriture réelle)
Tests Python, Node, navigateur multi-écrans, pannes simulées et base Postgres jetable pour vérifier les privilèges SQL. Le job de publication n'est exécutable que depuis main. Ne pas exécuter `sync_live.py` avec des secrets réels sur une branche de recette.

## Déploiement prudent
1. Valider la CI du candidat exact et vérifier la disponibilité et les quotas des services Free existants.
2. Appliquer uniquement la nouvelle table, les grants explicites et la politique de lecture de `backend/clan-public-live.sql` ; vérifier les rôles et absence d'accès en écriture pour anon/authenticated. Ne toucher à aucun objet privé. Conserver un état de retour.
3. Partir de la tête main la plus récente, vérifier les trois fichiers JSON inchangés et l'absence de conflit. S'assurer qu'aucune synchronisation ancienne n'est en cours. Mettre en ligne le code uniquement après autorisation.
4. Exécuter un cycle complet (bootstrap depuis la dernière sauvegarde Git si la table est vide), vérifier la lecture publique et le DOM du site réel, puis un cycle rapide et le cycle complet suivant. Vérifier la concordance des archives, du nombre de joueurs, du dernier relevé et du classement. Aucun test de compte/message authentifié réel sans accord.
5. Adapter la surveillance mensuelle/horaire : la nouvelle source `clan_public_live.full` est le relevé principal ; les trois JSON main et /data sont le secours sauvegardé quatre fois par jour. Pour l'attribution mensuelle, lire les honneurs du dernier relevé complet confirmé, jamais une sauvegarde plus ancienne. Surveiller l'egress et les limites gratuites Supabase ; rester sur la formule Free sans achat.
6. Si un problème majeur survient, revenir au code antérieur **en sauvegardant d'abord les trois documents les plus récents et les deltas de guerre** ; ne pas effacer les objets ou les archives, ne pas forcer main. Ne pas remettre l'ancienne synchronisation en service à partir d'une archive obsolète.

## Budget
Le dépôt est public et les runners standard GitHub Actions ne nécessitent pas de nouvel abonnement. Supabase Free a des quotas partagés, notamment 5 Go d'egress non mis en cache et 5 Go mis en cache ; le relevé de guerre compact et la lecture conditionnelle du relevé complet limitent le trafic. Vérifier la consommation réelle avant et après mise en service. Les builds Cloudflare passent à environ 120 sauvegardes par mois, hors modifications normales du code. Aucune augmentation de plan automatique.
