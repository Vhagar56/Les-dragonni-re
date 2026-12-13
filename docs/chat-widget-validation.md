# Validation du tchat flottant — feature/chat-flottant

Dernière analyse documentée : 2026-12-13 (UTC). Cette note ne constitue pas une autorisation de fusion ou de publication.

## Périmètre et garde-fous

- Travail effectué uniquement sur `feature/chat-flottant`.
- Aucun changement des politiques RLS, de la publication Realtime, du lecteur musical ou de ses réglages.
- Aucun merge, déploiement ou publication effectué.
- Le widget de la branche feature est compact (CSS `#dragon-chat-panel` : largeur maximale 360 px, hauteur maximale 480 px); son en-tête ne contient plus le lien « Plein écran ».

## Workflows multi-navigateurs

Les workflows 222, 223 et 229 sont terminés avec conclusion `success`.

| Workflow | Run GitHub | Chromium | Firefox | WebKit Linux | WebKit macOS | Musique WebKit Linux/macOS |
|---|---:|---:|---:|---:|---:|---:|
| 222 | 49031278605 | 15/15 | 15/15 | 15/15 | 15/15 | 2/2 + 2/2 |
| 223 | 49031282637 | 15/15 | 15/15 | 15/15 | 15/15 | 2/2 + 2/2 |
| 229 | 49084355293 | 15/15 | 15/15 | 15/15 | 15/15 | 2/2 + 2/2 |

Les tests de conversation utilisent un client Supabase simulé. Ils vérifient notamment l'ouverture/fermeture/réouverture, l'accès clavier, le chargement différé, le rendu responsive, l'envoi/réception simulés et l'abonnement Realtime simulé. Ils ne prouvent pas à eux seuls un échange entre deux comptes Supabase réels.

## Comparaison des performances — workflow 229

Source : artefact `performance-main-vs-chat-flottant`, généré le 2026-12-13 à 07:59:49 UTC. 5 répétitions par scénario, Chromium, desktop 1440×900 et mobile 390×844. Valeurs ci-dessous : médianes des 5 répétitions.

| Appareil / état | Branche | LCP ms | CLS | Max Event Duration ms* | Requêtes | Transféré octets | Renderer Task ms** | Heap JS octets | Nœuds DOM |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Desktop fermé | main | 224 | 0.0667 | 128 | 19 | 740443 | 231.510 | 1537436 | 1969 |
| Desktop fermé | feature | 212 | 0.0667 | 120 | 20 | 740300 | 246.665 | 1540860 | 2033 |
| Desktop ouvert | main | 228 | 0.0667 | 136 | 30 | 783677 | 289.921 | 3444640 | 2181 |
| Desktop ouvert | feature | 224 | 0.0667 | 128 | 29 | 784363 | 305.729 | 3443172 | 2218 |
| Mobile fermé | main | 156 | 0 | 64 | 20 | 741908 | 172.620 | 1542192 | 2155 |
| Mobile fermé | feature | 152 | 0 | 56 | 20 | 740300 | 161.965 | 1542324 | 2209 |
| Mobile ouvert | main | 156 | 0 | 56 | 30 | 783677 | 219.685 | 3447548 | 2349 |
| Mobile ouvert | feature | 148 | 0 | 56 | 30 | 785828 | 204.503 | 3449508 | 2412 |

- Les 40 échantillons (8 scénarios × 5 répétitions) ont été recueillis.
- Aucune requête échouée n'a été comptabilisée dans les échantillons.
- La branche main contient déjà un widget flottant (PR #4 fusionnée); les mesures « ouvert » des deux branches ouvrent donc le panneau réellement présent sur chacune.
- Les différences de transfert sont faibles : feature est à -143 octets desktop fermé, +686 desktop ouvert, -1608 mobile fermé et +2151 mobile ouvert par rapport à main.
- Aucun INP n'est revendiqué : `maxEventDurationMs` est uniquement un proxy d'événement.
- `rendererTaskTimeMs` et `rendererScriptTimeMs` sont des durées cumulées du renderer Chromium sur l'échantillon, pas un pourcentage CPU. Heap et DOM sont des instantanés CDP.
- Les octets Resource Timing peuvent sous-estimer certaines ressources cross-origin lorsque Timing-Allow-Origin n'est pas exposé.

## Supabase — état réel observé

Projet connecté : `inspbckspdpgcjgatqls`.

- RLS activé sur les tables de tchat examinées.
- La table `chat_messages` est inscrite dans la publication `supabase_realtime`.
- Les politiques existantes encadrent la lecture par `is_chat_member()` et `is_chat_banned()`; l'insertion exige `author_id = auth.uid()`, l'appartenance au chat et l'absence de bannissement. Les suppressions admin/modérateur restent gérées par les politiques existantes.
- Aucune politique ni permission n'a été modifiée.
- La requête de logs Realtime n'a retourné aucun avertissement/erreur sur la période interrogée.
- Les logs Auth ont montré des tentatives avec identifiants invalides (HTTP 400) et un ancien refresh token invalide. Ces entrées ne prouvent pas une panne générale, mais ne permettent pas non plus de certifier une connexion utilisateur réussie.

## Campagne 233 — commit `38cd4b49`

Workflow GitHub Actions : `49091621252`, terminé le 2026-12-13 avec conclusion `success`. Les cinq jobs sont verts :

- Chromium Ubuntu : 15/15 tests navigateur.
- Firefox Ubuntu : 15/15 tests navigateur.
- WebKit Ubuntu : 15/15 tests navigateur et 2/2 tests musicaux isolés.
- WebKit macOS natif : 15/15 tests navigateur et 2/2 tests musicaux isolés.
- Comparaison de performances : 40 échantillons, 5 répétitions par scénario (desktop/mobile, fermé/ouvert, main/feature).

Les quatre scénarios « ouvert » confirment que le bouton du widget est trouvé, cliqué et que le panneau est visible. Aucun échec de requête dans les 40 échantillons.

### Performances — workflow 233

Médianes des cinq répétitions, Chromium, desktop 1440×900 et mobile 390×844 :

| Appareil / état | Branche | LCP ms | CLS | Max Event Duration ms* | Requêtes | Transféré octets | Renderer Task ms** |
|---|---|---:|---:|---:|---:|---:|---:|
| Desktop fermé | main | 196 | 0 | 112 | 19 | 740443 | 262.30 |
| Desktop fermé | feature | 196 | 0 | 112 | 19 | 738835 | 267.18 |
| Desktop ouvert | main | 220 | 0.0667 | 136 | 29 | 782212 | 322.07 |
| Desktop ouvert | feature | 192 | 0 | 120 | 30 | 785828 | 299.95 |
| Mobile fermé | main | 136 | 0 | 64 | 20 | 741908 | 157.78 |
| Mobile fermé | feature | 136 | 0 | 64 | 19 | 738835 | 162.92 |
| Mobile ouvert | main | 148 | 0 | 72 | 30 | 783677 | 212.58 |
| Mobile ouvert | feature | 132 | 0 | 64 | 29 | 784363 | 206.52 |

`maxEventDurationMs` reste un proxy de réactivité, pas une mesure INP officielle. Les durées renderer sont des durées cumulées Chromium, pas un pourcentage CPU. Les mesures de transfert utilisent Resource Timing.

### Avertissements de l'environnement CI

Les jobs affichent des avertissements de dépréciation Node.js 20 des actions GitHub, ainsi que des avertissements Node sur `punycode` et `url.parse()`. Ils n'ont pas fait échouer les tests et ne démontrent pas un défaut fonctionnel du site. Une mise à jour des dépendances/actions devra être planifiée séparément, sans la mélanger au correctif du tchat.

## Audit de sécurité Supabase — 2026-12-13

Le conseiller de sécurité Supabase a également retourné les constats suivants. Ils sont consignés sans modification de schéma, de fonction, de rôle ou de politique :

- Information : `public.chat_admins` a RLS activé et aucune policy directe. Cela bloque l'accès direct par défaut; l'accès indirect utilisé par les fonctions SECURITY DEFINER doit rester intentionnel et contrôlé.
- Avertissement : `public.is_chat_admin()`, `public.is_chat_banned()` et `public.is_chat_member()` sont des fonctions SECURITY DEFINER exécutables par les utilisateurs authentifiés via RPC. Leurs définitions inspectées utilisent `auth.uid()`, sont `STABLE` et fixent `search_path` à vide. Le conseiller recommande de vérifier que leur exposition RPC est volontaire; aucune révocation n'a été faite car le client du tchat dépend de ces appels.
- Avertissement : la protection Supabase Auth contre les mots de passe compromis est désactivée. C'est un réglage Auth à examiner dans le tableau de bord; il n'a pas été changé durant cette passe.

Ces constats ne prouvent pas une exploitation ou une fuite, mais empêchent de déclarer l'audit de sécurité entièrement vierge. À examiner avant la publication.

## Contrôles RLS en base réelle — 2026-12-13

Contrôles SQL exécutés sur le projet Supabase réel `inspbckspdpgcjgatqls`, dans des transactions explicitement annulées (`ROLLBACK`) :

- Rôle `anon` : SELECT sur `chat_messages` refusé par les privilèges SQL (attendu).
- Rôle `authenticated` avec UUID non membre : 0 message visible et `is_chat_member() = false).
- Rôle `authenticated` avec UUID d'un membre autorisé : 4 messages visibles.
- Tentative d'INSERT en tant que membre autorisé : INSERT accepté (id de test retourné), puis annulé par ROLLBACK; aucune ligne de test conservée.
- Appel `is_chat_banned()` pour l'UUID utilisé dans le contrôle de bannissement : false. La table `chat_bans` ne contenait aucun enregistrement au moment de l'inspection, donc le comportement d'un utilisateur réellement banni n'a pas été démontré.
- Les policies lues confirment que la lecture et l'envoi sont conditionnés par l'appartenance, l'état de bannissement et `auth.uid()`; l'admin/modération disposent de règles séparées.

Ces tests sont des validations RLS réelles au niveau SQL, mais ne remplacent pas un test de bout en bout avec deux sessions Auth réelles ni un contrôle du flux Realtime sur deux navigateurs. Aucune policy, donnée persistante ou migration n'a été modifiée.

## Contrôle RLS supplémentaire : bannissement — 2026-12-13

Un test supplémentaire a été exécuté dans une transaction SQL avec le rôle `authenticated`, en utilisant l'UUID du membre existant :

- insertion temporaire de son UUID dans `chat_bans`;
- `is_chat_banned()` retourne `true`;
- lecture de `chat_messages` retourne 0 ligne;
- `ROLLBACK` exécuté à la fin : le bannissement de test n'est pas conservé.

Cela valide réellement la condition RLS de bannissement au niveau Postgres, sans modifier durablement les données. Cela ne teste pas encore la révocation d'un canal Realtime côté client ni une session navigateur Auth réelle.

## Validation manuelle réelle sur aperçu Cloudflare — 2026-12-13

Ces validations ont été réalisées par l'utilisateur sur le déploiement temporaire de la branche `feature/chat-flottant`, après correction de l'en-tête `X-Frame-Options` :

- Le premier aperçu (`d99fc63f...`) a montré un panneau intégré bloqué; le diagnostic a identifié `X-Frame-Options: DENY`.
- Le fichier `_headers` a été corrigé sur la branche feature uniquement : `X-Frame-Options: SAMEORIGIN`. Commit : `1287d3d483c3af260564c2d1417c15b2fc96a7c3`.
- Le nouvel aperçu (`f0a9fab3...`) a permis d'afficher le widget, la session connectée, l'historique et le champ de saisie.
- L'utilisateur a confirmé 5/5 messages reçus instantanément de Vhagar vers le second compte, puis 5/5 dans le sens inverse, sans actualisation manuelle.
- L'utilisateur a confirmé que la déconnexion/reconnexion du second compte n'a pas perturbé l'autre session et que l'accès a fonctionné à nouveau après reconnexion.
- L'utilisateur a confirmé le contrôle sur iPhone comme réussi. Aucun relevé instrumenté du clavier ou des dimensions physiques n'a été collecté; il s'agit d'une validation visuelle/manuelle rapportée par l'utilisateur, pas d'une mesure automatisée.

Ces tests confirment un échange réel bidirectionnel entre deux sessions utilisateur sur l'aperçu, distinct des tests navigateur à client simulé.

## Nettoyage de l'aperçu Cloudflare — 2026-12-13

- Déploiement `d99fc63f-6c0a-4be4-81dd-bce1af18c693` : l'API Cloudflare retourne 404 après suppression.
- Déploiement `f0a9fab3-77e7-413c-8260-8c811bad8a33` : l'API Cloudflare retourne 404 après suppression.
- Le projet Pages conserve `main` comme branche de production et `preview_deployment_setting = none`.
- Aucun déploiement de production n'a été déclenché. Les deux URL d'aperçu temporaires ne sont plus disponibles.

## État de la validation

Les échanges réels, la reconnexion et le contrôle iPhone sont maintenant confirmés par l'utilisateur. Les workflows automatisés restent ceux listés plus haut; le workflow 233 a réussi sur le commit `38cd4b49`. Le commit `1287d3d` ajoute ensuite la correction d'intégration iframe; aucun workflow CI n'a été déclenché automatiquement pour ce commit après la désactivation temporaire des aperçus.


## Modifications ciblées présentes dans la branche

- `9a7ba439` : la bulle ne charge plus les vérifications admin/modérateur et les données de profil/identité réservées à l'espace membre.
- `59ced084` : instrumentation des appels RPC dans le test de la bulle.
- `4b41172f` : correction des retours à la ligne du test.
- Les derniers commits ajoutent une note de comparaison exacte (main possède déjà le widget) et verrouillent par test les dimensions 360×480 px ainsi que l'absence du lien « Plein écran ».

La branche reste en validation. Ne pas fusionner, déployer ou publier sans accord explicite.


## Campagne de revue isolée — PR #5, commit `583188e6`

Workflow GitHub Actions : `49097228323`, terminé le 2026-12-13 avec conclusion `success`. Les cinq jobs sont verts :

- Chromium Ubuntu : 15/15 tests navigateur.
- Firefox Ubuntu : 15/15 tests navigateur.
- WebKit Ubuntu : 15/15 tests navigateur et 2/2 tests musicaux isolés.
- WebKit macOS natif : 15/15 tests navigateur et 2/2 tests musicaux isolés.
- Comparaison de performances : 40 échantillons, 5 répétitions par scénario (desktop/mobile, fermé/ouvert, main/feature).

Les quatre scénarios « ouvert » confirment que le bouton est disponible et que le panneau devient visible. Aucun échec de requête dans les 40 échantillons.

### Performances — workflow 49097228323

Source : artefact `performance-main-vs-chat-flottant`, généré le 2026-12-13 à 10:19:43 UTC. Médianes des cinq répétitions, Chromium, desktop 1440×900 et mobile 390×844 :

| Appareil / état | Branche | LCP ms | CLS | Max Event Duration ms* | Requêtes | Transféré octets | Renderer Task ms** | Renderer Script ms** | Heap JS octets | Nœuds DOM |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Desktop fermé | main | 212 | 0.0667 | 120 | 19 | 740441 | 228.849 | 6.106 | 1537188 | 1969 |
| Desktop fermé | feature | 220 | 0.0667 | 128 | 19 | 740441 | 216.718 | 5.065 | 1537436 | 1967 |
| Desktop ouvert | main | 220 | 0.0667 | 128 | 29 | 782210 | 265.603 | 9.845 | 3441212 | 2163 |
| Desktop ouvert | feature | 212 | 0.0667 | 120 | 29 | 785969 | 293.365 | 8.418 | 3441472 | 2170 |
| Mobile fermé | main | 152 | 0 | 64 | 20 | 741906 | 157.099 | 4.726 | 1542516 | 2155 |
| Mobile fermé | feature | 152 | 0 | 64 | 20 | 741906 | 151.881 | 4.414 | 1542192 | 2153 |
| Mobile ouvert | main | 160 | 0 | 64 | 29 | 782210 | 191.103 | 7.443 | 3444120 | 2331 |
| Mobile ouvert | feature | 148 | 0 | 56 | 30 | 787434 | 193.693 | 8.055 | 3447116 | 2356 |

- Les 40 échantillons ont été recueillis; le bouton et le panneau ont été trouvés dans les 20 échantillons où l'ouverture était demandée.
- Aucune requête échouée dans les échantillons.
- La comparaison n'est pas uniformément meilleure : en desktop ouvert, le temps cumulé de tâches du renderer médian est de 293.365 ms sur feature contre 265.603 ms sur main (+27.762 ms, environ +10.5 %), et le transfert augmente de 3 759 octets. En mobile ouvert, le renderer est à 193.693 ms contre 191.103 ms (+2.590 ms) et le transfert augmente de 5 224 octets. Ces écarts sont observés sur ce banc Chromium, sans seuil de performance prédéfini; ils ne suffisent pas à eux seuls à conclure à une régression perceptible.
- Le LCP médian desktop fermé est 8 ms plus élevé sur feature (220 contre 212 ms); desktop ouvert est 8 ms plus bas (212 contre 220 ms). Mobile fermé est égal (152 ms) et mobile ouvert est 12 ms plus bas (148 contre 160 ms).
- Aucun INP n'est revendiqué : `maxEventDurationMs` est uniquement un proxy d'événement.
- `rendererTaskTimeMs` et `rendererScriptTimeMs` sont des durées cumulées du renderer Chromium sur l'échantillon, pas un pourcentage CPU. Heap et DOM sont des instantanés CDP.
- Les octets Resource Timing peuvent sous-estimer certaines ressources cross-origin lorsque Timing-Allow-Origin n'est pas exposé.

### Préservation du lecteur musical

Les tests musicaux isolés sont réussis sur WebKit Linux et WebKit macOS (2/2 chacun). Le contenu de `tests/music.spec.cjs` et les blocs de lecteur/contrôle audio comparés à la base `main` sont inchangés. Aucun réglage, position, icône ni comportement musical n'a été modifié dans cette passe.

### État après campagne

Tous les contrôles CI de la PR #5 sont verts. Les tests de conversation navigateur restent simulés pour Supabase; les échanges bidirectionnels réels 5/5 + 5/5 et le contrôle iPhone demeurent les validations manuelles rapportées dans la section précédente. Aucune nouvelle session Supabase réelle n'a été ouverte pendant cette campagne. La PR reste en brouillon et ne doit pas être fusionnée ou déployée sans accord explicite.


## Vérification de reprise — campagne #5 commit `7a5a37e` (workflow 235)

Le 2026-12-13, le workflow `49097664412` s'est terminé avec succès. Les cinq jobs sont terminés et verts :

- Chromium Ubuntu : 15/15.
- Firefox Ubuntu : 15/15.
- WebKit Ubuntu : 15/15, puis tests audio isolés : 2/2.
- WebKit macOS Intel natif : 15/15, puis tests audio isolés : 2/2.
- Comparaison de performances : succès, artefact `performance-main-vs-chat-flottant` (ID `16669830426`, 3 843 octets).

Les journaux contiennent un premier `curl` de disponibilité du serveur local en échec immédiat sur le port 8000, suivi du lancement effectif des suites Playwright qui réussissent. Ce message est donc un contrôle de disponibilité initial, pas un échec des tests navigateur. Avertissements de dépréciation Node/punycode relevés; aucun échec de test associé.

### Mesures recalculées depuis l'artefact du workflow 235

40 échantillons, cinq répétitions pour chaque combinaison, médianes calculées directement depuis `performance-comparison.json`. Chromium, desktop 1440×900, mobile 390×844 :

| Appareil / état | Branche | LCP ms | CLS | Max Event Duration ms* | Requêtes | Transféré octets | Renderer Task ms** | Renderer Script ms** | Heap JS octets | Nœuds DOM |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Desktop fermé | main | 308 | 0.0667 | 208 | 19 | 740441 | 312.527 | 7.105 | 1537188 | 1969 |
| Desktop fermé | feature | 260 | 0.0668 | 160 | 19 | 740441 | 279.245 | 6.440 | 1537188 | 1967 |
| Desktop ouvert | main | 252 | 0.0667 | 152 | 29 | 782210 | 357.317 | 10.023 | 3444640 | 2163 |
| Desktop ouvert | feature | 260 | 0.0668 | 160 | 29 | 785969 | 365.385 | 10.583 | 3441472 | 2170 |
| Mobile fermé | main | 156 | 0 | 64 | 20 | 741906 | 188.954 | 5.370 | 1565692 | 2155 |
| Mobile fermé | feature | 168 | 0 | 64 | 19 | 740441 | 172.156 | 5.304 | 1542192 | 2135 |
| Mobile ouvert | main | 160 | 0 | 64 | 29 | 782210 | 219.401 | 8.514 | 3444120 | 2331 |
| Mobile ouvert | feature | 156 | 0 | 64 | 29 | 785969 | 218.610 | 8.368 | 3445932 | 2338 |

Aucune requête échouée dans les 40 échantillons; le bouton est disponible dans les 40 échantillons et le panneau s'ouvre dans les 20 scénarios ouverts.

Interprétation : desktop fermé, feature améliore la médiane LCP de 48 ms et les tâches renderer de 33.282 ms. Desktop ouvert, LCP feature est 8 ms plus élevé et tâches renderer 8.068 ms plus élevées; transfert +3 759 octets. Mobile fermé, LCP feature +12 ms, mais tâches renderer -16.798 ms et une requête de moins. Mobile ouvert, LCP feature -4 ms et tâches renderer -0.791 ms; transfert +3 759 octets. Ces résultats sont mixtes, sans seuil de régression prédéfini. Aucun INP standard n'est revendiqué : Max Event Duration est un proxy. Les durées renderer ne sont pas un pourcentage CPU; heap/DOM sont des instantanés CDP. Resource Timing peut sous-estimer des ressources cross-origin sans Timing-Allow-Origin.

### Synchronisation de la base

Au moment du contrôle, la branche de revue est à 10 commits au-dessus et 1 commit derrière `main`. Le seul commit présent sur `main` depuis la base de revue touche `data/members.json` et `data/progress.json`; aucun de ces fichiers ne figure dans les cinq fichiers modifiés de la PR. Le diff PR reste limité à `chat.html`, `index.html`, `tests/browser.spec.cjs`, `tests/performance-compare.cjs` et ce rapport. Ne pas importer automatiquement les fichiers de données dans cette PR.

Les tests de conversation CI restent simulés côté Supabase. Les échanges réels deux comptes (5/5 dans chaque sens), reconnexion et contrôle iPhone sont des confirmations manuelles rapportées précédemment par l'utilisateur, pas des résultats de cette exécution CI.

La PR #5 reste ouverte en brouillon. Aucune fusion, aucun déploiement, aucune publication.


## Campagne après mise à niveau Node.js 24 et actions v7 — 2026-12-13

Commit testé : `a1affd9e5724cd6d951287fd815c3e6e00bba3e6`. Workflow : `49114194970`, conclusion `success`; les cinq jobs sont terminés verts :

- Chromium Ubuntu : succès.
- Firefox Ubuntu : succès.
- WebKit Linux : succès; configuration audio virtuelle et tests musicaux isolés exécutés avec succès.
- WebKit macOS Intel natif : succès; tests musicaux isolés exécutés avec succès.
- Comparaison de performances : succès, artefact `performance-main-vs-chat-flottant` ID `16676127133`, téléchargé et analysé.

Les quatre suites Playwright ont chacune 15 tests, soit 60 tests navigateur réussis. Les tests musicaux isolés WebKit Linux et WebKit macOS sont 2/2 chacun, soit 4/4. Les étapes audio/music sont volontairement ignorées sur Chromium et Firefox. La mise à niveau `actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7` et Node.js 24 passe les workflows sans échec.

### Médianes recalculées depuis l'artefact 16676127133

40 échantillons, cinq répétitions par scénario, Chromium, desktop 1440×900 et mobile 390×844 :

| Appareil / état | Branche | LCP ms | CLS | Max Event Duration ms* | Requêtes | Échecs | Transféré octets | Renderer Task ms** | Renderer Script ms** | Heap JS octets | Nœuds DOM |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Desktop fermé | main | 336 | 0.0667 | 168 | 19 | 0 | 742063 | 327.867 | 7.819 | 1537876 | 1993 |
| Desktop fermé | feature | 284 | 0.0668 | 152 | 19 | 0 | 742063 | 271.284 | 6.077 | 1537876 | 1991 |
| Desktop ouvert | main | 272 | 0.0667 | 144 | 29 | 0 | 783832 | 315.646 | 11.381 | 3441900 | 2187 |
| Desktop ouvert | feature | 276 | 0.0668 | 152 | 30 | 0 | 789056 | 330.911 | 10.229 | 3445588 | 2194 |
| Mobile fermé | main | 188 | 0 | 64 | 20 | 0 | 743528 | 201.440 | 5.746 | 1602184 | 2183 |
| Mobile fermé | feature | 184 | 0 | 64 | 19 | 0 | 742063 | 189.540 | 5.708 | 1597356 | 2163 |
| Mobile ouvert | main | 192 | 0 | 72 | 30 | 0 | 785297 | 256.428 | 9.170 | 3470636 | 2377 |
| Mobile ouvert | feature | 188 | 0 | 64 | 30 | 0 | 789056 | 248.537 | 9.037 | 3498108 | 2384 |

Aucune requête échouée dans les 40 échantillons. Le bouton du widget était disponible dans les 40 cas et le panneau s'est ouvert dans les 20 cas ouverts.

Interprétation : desktop fermé, feature améliore la médiane LCP de 52 ms et renderer TaskDuration de 56.583 ms. Desktop ouvert, feature est légèrement moins favorable : LCP +4 ms, Event Timing proxy +8 ms, une requête supplémentaire, +5 224 octets et Renderer TaskDuration +15.265 ms; le temps ScriptDuration est toutefois inférieur de 1.152 ms. Mobile fermé, feature LCP -4 ms, une requête de moins et tâches renderer -11.9 ms. Mobile ouvert, LCP -4 ms, proxy Event Timing -8 ms, tâches renderer -7.891 ms, mais transfert +3 759 octets et heap/DOM un peu plus élevés. Résultats globalement proches et mixtes, sans seuil de régression prédéfini.

*Max Event Duration est un proxy de réactivité, pas une mesure INP standard. **Renderer Task/Script sont des durées cumulées du renderer Chromium, pas un pourcentage CPU. Heap et DOM sont des instantanés CDP. Resource Timing peut sous-estimer les ressources cross-origin sans Timing-Allow-Origin.

### État de la revue après cette campagne

- PR #5 toujours ouverte en brouillon, non fusionnée.
- Diff limité à six fichiers : `.github/workflows/quality.yml`, `chat.html`, `docs/chat-widget-validation.md`, `index.html`, `tests/browser.spec.cjs`, `tests/performance-compare.cjs`.
- Les tests Supabase de CI restent simulés. Les échanges réels deux comptes (5/5 dans chaque sens), reconnexion et contrôle iPhone restent les confirmations manuelles rapportées précédemment par l'utilisateur.
- Aucun déploiement, aucune publication, aucune modification des politiques RLS.
