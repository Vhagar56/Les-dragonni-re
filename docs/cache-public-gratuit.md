# Cache public gratuit — proposition isolée

Compte Workers Free confirmé. Aucun passage payant autorisé.

- Publication centralisée vers KV par le collecteur, jamais de lecture Supabase déclenchée par un visiteur.
- Deux clés publiques, guerre et instantané complet; maximum nominal 288 + 96 écritures par jour. Aucun retry illimité. Les relances manuelles doivent être comptabilisées avant activation.
- Ne pas exposer les secrets de collecte dans le navigateur. Ne pas modifier les comptes, le chat ou leurs permissions.
- Réponse publique cacheable, horodatage réel conservé. Repli vers JSON statiques si quota, indisponibilité ou validation échouée; ne jamais annoncer EN LIVE avec guerre âgée de plus de 15 minutes.
- KV est éventuellement cohérent: refuser les versions plus anciennes que la dernière version valide connue.
- Avant activation: vérifier les limites cumulées Workers et KV, tester concurrence, erreurs 429/5xx, données périmées, repli et reprise. Ne pas confondre cache local et plafond global de lectures.
- Production inchangée tant que ces contrôles et la protection des quotas ne sont pas validés. Aucun achat ni abonnement supplémentaire.
