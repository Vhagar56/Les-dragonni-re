# Les Dragonnière — synchronisation automatique

Ce dossier contient :
- `index.html` : le site web ;
- `sync_clan.py` : récupère les informations du clan et de ses membres depuis l'API officielle ;
- `data/members.json` : fichier généré automatiquement, lu par le site ;
- `.env.example` : modèle de configuration du jeton API ;
- `crontab.example` : synchronisation horaire.

## Important : le tag du clan
Le tag transmis dans la conversation était `#2UO2QL99C`. Les tags Clash of Clans utilisent le chiffre zéro `0` et non la lettre `O`. Le projet est donc préconfiguré avec `#2U02QL99C`. Vérifiez ce tag dans le jeu avant la mise en service.

## Mise en service
1. Louer un petit serveur Linux (VPS) disposant d'une IPv4 publique fixe. L'API Supercell lie les clés API à des adresses IP autorisées ; un simple hébergement statique ne peut pas faire la synchronisation.
2. Sur https://developer.clashofclans.com/ créer une clé API pour Clash of Clans. Dans les adresses IP autorisées, inscrire l'IPv4 publique fixe du VPS.
3. Copier le dossier sur le VPS, par exemple dans `/opt/dragonniere`.
4. Copier `.env.example` en `.env`, puis coller le jeton dans `COC_API_TOKEN`. Protéger le fichier : `chmod 600 .env`.
5. Lancer un premier test :
   `set -a && . ./.env && set +a && python3 sync_clan.py`
6. Installer un serveur web (par exemple Nginx) pour publier le contenu du dossier. Le site et `data/members.json` doivent être servis sous le même domaine.
7. Ajouter la ligne de `crontab.example` au crontab du compte qui possède le dossier (`crontab -e`).

## Sécurité
- Ne jamais mettre le jeton API dans `index.html`, dans le JavaScript du navigateur, ni dans un dépôt public.
- Ne pas envoyer le fichier `.env` ou le jeton dans une conversation.
- Restreindre les permissions du fichier `.env`.
- L'API est en lecture seule : elle permet d'afficher les informations du jeu, pas de modifier le clan.

## Données affichées
Le site affiche automatiquement pseudo, rôle, niveau HDV, trophées et dons. Le classement est trié par trophées. Les statistiques du clan sont reprises de l'API. Le niveau 7 saisi manuellement sert de valeur de secours avant la première synchronisation.


## Inscription automatique à l'espace membre

La fonctionnalité est préparée dans la branche `feature/inscription-automatique-clan`.
Elle s'appuie sur la liste `data/members.json`, déjà synchronisée depuis l'API Clash of Clans par le workflow horaire existant.

### Déploiement Supabase (à faire après revue)

1. Appliquer la migration `supabase/migrations/20261213200000_clan_auto_membership.sql`.
2. Déployer l'Edge Function `supabase/functions/clan-membership/index.ts` sous le nom `clan-membership`, avec la vérification JWT activée.
3. Vérifier que les variables Supabase `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont disponibles dans l'environnement de la fonction (la clé service_role ne doit jamais être publiée dans le navigateur ou dans Git).
4. Dans les secrets GitHub du dépôt, ajouter `SUPABASE_SERVICE_ROLE_KEY` avec la clé service_role du projet Supabase. Elle sert uniquement au workflow planifié de réconciliation.
5. Activer le workflow `.github/workflows/reconcile-clan-access.yml` après fusion sur la branche principale.

### Règles

- Le visiteur peut créer un compte, mais doit confirmer son e-mail.
- Le tag est comparé côté serveur à la liste officielle synchronisée du clan.
- Un tag reconnu active automatiquement l'accès membre.
- Un tag absent reste en attente ; l'administrateur peut accepter manuellement une demande exceptionnelle ou la refuser.
- Un tag ne peut pas être utilisé par deux comptes actifs. Un tag refusé manuellement reste bloqué même si la personne recrée un compte ; seul un administrateur peut le libérer après réexamen.
- Le contrôle horaire démarre un délai de grâce de 7 jours après le départ du clan ; un retour avant la fin du délai réactive l'accès.
- Si la synchronisation du roster a plus de 4 heures, la fonction refuse de prendre une décision automatique pour éviter une révocation due à une panne de synchronisation.

### Limite d'identité

Un tag Clash of Clans et le nom du joueur sont des informations visibles publiquement. Leur correspondance avec le clan prouve l'appartenance du tag au clan, mais pas à elle seule que la personne qui crée le compte contrôle ce compte de jeu. Pour une authentification forte du propriétaire du compte, il faudrait ajouter une preuve de contrôle distincte.
