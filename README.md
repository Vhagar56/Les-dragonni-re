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
