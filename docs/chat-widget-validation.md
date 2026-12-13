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

## Blocages et validations encore nécessaires

1. Réaliser un échange réel entre deux comptes autorisés distincts (authentification, INSERT, réception Realtime par l'autre session) : non validé par les tests simulés ni par les logs disponibles.
2. Effectuer un contrôle visuel sur un iPhone physique : non réalisé par les runners CI.
3. Rejouer le workflow 231 après les derniers ajouts de tests de dimensions et la correction de la note de comparaison.

## Modifications ciblées présentes dans la branche

- `9a7ba439` : la bulle ne charge plus les vérifications admin/modérateur et les données de profil/identité réservées à l'espace membre.
- `59ced084` : instrumentation des appels RPC dans le test de la bulle.
- `4b41172f` : correction des retours à la ligne du test.
- Les derniers commits ajoutent une note de comparaison exacte (main possède déjà le widget) et verrouillent par test les dimensions 360×480 px ainsi que l'absence du lien « Plein écran ».

La branche reste en validation. Ne pas fusionner, déployer ou publier sans accord explicite.
