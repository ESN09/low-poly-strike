# Bismillah c'est les ténèbres

Jeu de tir à la première personne, dans le navigateur ou sous Windows, seul ou jusqu'à 8 joueurs en ligne.

**Jouer :** https://low-poly-strike.onrender.com

- `server.js` : la page, le jeu et les salles en ligne. Lancement : `node server.js` (Node 18 ou plus, aucune dépendance)
- `public/jeu` : la version navigateur, déjà compressée. Ces fichiers sont fabriqués, ne les modifie pas à la main.
- Version Windows : [versions publiées](https://github.com/ESN09/low-poly-strike/releases/latest)
- Vérifier le serveur : `node test_serveur.js` (Node 22 ou plus)

Moteur : Godot (MIT), effets : Effekseer (MIT), terrain : Terrain3D (MIT), police : Roboto (Apache 2.0).

L'ancien jeu est conservé dans la branche `ancienne-version`.