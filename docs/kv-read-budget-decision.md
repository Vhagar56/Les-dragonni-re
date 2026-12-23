# Protection des lectures — décision de conception
Ne pas appeler Supabase pour chaque lecture publique, y compris pour compter les lectures. Cela déplacerait le problème de consommation.
Le cache HTTP par emplacement réduit les lectures KV mais ne constitue pas un plafond global. Les quotas Workers Free et KV Free restent des plafonds fournisseur, partagés avec les autres usages du compte. Aucun passage payant autorisé.
En cas de refus fournisseur (y compris si le Worker ne peut pas s'exécuter), le navigateur doit basculer directement vers les JSON statiques Pages, sans repasser par le Worker ni Supabase. Conserver les horodatages et signaler les données anciennes. Aucun retry immédiat en boucle.
Avant activation: vérifier le chemin statique indépendant, tester 429/503/erreur réseau, mesurer la consommation réelle et vérifier que le routage du Worker ne couvre pas les ressources statiques. Ne pas présenter le cache comme une garantie de disponibilité illimitée.
Les tests simulés de publication et lecture ne valident pas encore la configuration réelle, la collecte ni le repli navigateur.
