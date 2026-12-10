# Activation du propriétaire

Créer et vérifier le compte personnel de Vhagar dans Supabase Auth. Ne jamais utiliser un compte non vérifié ni transmettre de mot de passe.

Après vérification de son identité, effectuer dans une transaction SQL privilégiée l'ajout de son UUID dans chat_admins et chat_verified_names (nickname Vhagar). Vérifier que le compte existe et que son email est confirmé avant attribution. Ne jamais autoriser cette opération depuis le navigateur.

Dragooneleven et Soldier peuvent recevoir une identité vérifiée séparément, sans droit administratif automatique.

Avant publication : tester les accès anonyme, membre non approuvé, membre approuvé, suspendu et propriétaire. Configurer les URL de redirection Auth et tester la réception des liens de connexion.
