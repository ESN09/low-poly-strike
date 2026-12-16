# Jouer en ligne

Le serveur sert seulement à trouver les salles et à mettre les joueurs en relation. La partie tourne ensuite
directement entre vos PC : celui qui crée la salle est l'hôte, il calcule les IA, les vies et les scores.

## 1. Sur ton PC, ou entre PC du même réseau

1. Double-clique sur `Lancer le serveur.cmd`, à la racine du projet (ou dans le jeu : EN LIGNE, « Démarrer le serveur sur ce PC »).
   En ligne de commande : `node serveur/server.js`
2. Dans le jeu : EN LIGNE, CRÉER LA SALLE, puis COPIER LE LIEN.
3. Les autres collent ce lien dans « Code ou lien » et cliquent sur REJOINDRE.

La première fois, Windows demande si Node.js et le jeu peuvent utiliser le réseau : accepte pour les réseaux privés.
Sans cela, les autres PC ne verront pas le serveur.

## 2. Entre amis, par Internet

Le serveur doit être joignable par tous. Un hébergement gratuit suffit. Exemple avec Render :

1. Mets le dossier `serveur` dans un dépôt GitHub (aucun secret à l'intérieur).
2. Sur render.com, crée un « Web Service » à partir de ce dépôt.
   - Build Command : `npm install`
   - Start Command : `node server.js`
   - Instance : Free
   - Si `serveur` n'est pas à la racine du dépôt, indique-le dans « Root Directory ».
3. Render donne une adresse, par exemple `https://mes-salles.onrender.com`.
   Ajoute la variable `URL_PUBLIQUE` avec cette adresse, pour que les liens d'invitation soient corrects.
4. Dans le jeu, EN LIGNE, « Adresse » : colle cette adresse. Un ami qui reçoit ton lien n'a rien à régler.

À savoir sur l'offre gratuite : le service s'endort après 15 minutes sans activité et met environ une minute à se
réveiller. Le jeu attend jusqu'à 90 secondes. Il peut aussi redémarrer : une partie en liaison directe continue quand même.
Conditions à jour : https://render.com/docs/free

## Si deux PC n'arrivent pas à se relier directement

Certains réseaux (école, entreprise, mobile) bloquent la liaison directe. Après 9 secondes, le jeu fait passer la
partie par le serveur. Rien à faire, mais le délai augmente et le serveur consomme de la bande passante.

## Vie privée

- En liaison directe, les joueurs d'une même salle peuvent connaître l'adresse IP de l'hôte, et lui la leur. Joue avec des gens que tu connais.
- Pour se relier par Internet, le jeu interroge un serveur STUN public de Google, qui voit l'adresse IP. Pour un autre, règle `ICE`
  (exemple : `ICE=["stun:mon-serveur:3478"]`). Avec `ICE=[]`, il n'y en a aucun : cela suffit sur un même réseau.
- Le serveur n'enregistre rien. Une salle privée n'apparaît pas dans la liste.

## Réglages du serveur

| Variable | Rôle | Défaut |
|---|---|---|
| `PORT` | port d'écoute | 8910 |
| `URL_PUBLIQUE` | adresse mise dans les liens d'invitation | adresse du PC sur le réseau |
| `ICE` | serveurs STUN, en JSON | STUN public de Google |

Vérifier le serveur : `node serveur/test_serveur.js`
