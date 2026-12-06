# Iris

Les paroles synchronisées de ta musique, en grand sur ton Mac.

Iris est une app macOS qui détecte le morceau en cours dans **Spotify** ou **Musique** (Apple Music) et
affiche ses paroles en direct : la ligne chantée se remplit de couleur mot après mot, les autres
s'estompent, et les passages instrumentaux ont leurs petits points de respiration.

Ce dépôt contient trois choses :

| Dossier | Contenu |
| --- | --- |
| [`app/`](app) | L'application macOS (Electron). |
| [`site/`](site) | Le site de téléchargement, statique, hébergé sur Netlify. |
| [`shared/`](shared) | Le moteur d'affichage des paroles, commun à l'app et à la démo animée du site. |

La palette du projet : `#494991` · `#443D73` · `#5C749F` · `#8299BB` · `#DAE1EC`
(voir [`shared/tokens.css`](shared/tokens.css), la seule source de ces couleurs).

Le fond est un shader WebGL « soie nacrée » ([`shared/backdrop.js`](shared/backdrop.js)) qui bat à chaque
nouvelle ligne ; sans WebGL ou avec « réduire les animations », le site retombe sur des taches de couleur CSS
ou une image fixe. Le défilement des paroles utilise un ressort (voir [`shared/lyrics-view.js`](shared/lyrics-view.js)).

## Comment ça marche

- **Morceau en cours** : un petit script JXA (`osascript`) interroge Spotify et Musique chaque seconde
  environ (titre, artiste, durée, position, état). Il n'interroge que les apps déjà ouvertes.
  macOS demande une fois l'autorisation « Automatisation ». Iris ne pilote jamais la lecture.
- **Paroles** : récupérées sur [LRCLIB](https://lrclib.net) (base collaborative, gratuite, sans clé d'API).
  Seuls le titre, l'artiste, l'album et la durée du morceau sont envoyés. Paroles synchronisées si
  elles existent, sinon texte seul, sinon un message.
- **Affichage** : la position est estimée à chaque frame entre deux relevés, ce qui donne une animation
  fluide. Un décalage réglable (boutons − / + ou touches `[` / `]`) compense les écarts éventuels.

## Styles d'affichage

Deux mises en page des paroles, au choix (menu **Affichage**, ou touche `M`, ou ⌘1 / ⌘2) :

- **Mot par mot** (par défaut) : le mot chanté apparaît en très grand, les précédents rapetissent et
  s'empilent au-dessus, puis tout s'envole à la ligne suivante ([`kinetic-view.js`](shared/kinetic-view.js)).
- **En lignes** : lignes de tailles variées, inclinées et décalées, la ligne chantée se remplit
  ([`lyrics-view.js`](shared/lyrics-view.js)). C'est aussi l'affichage des paroles non synchronisées.

À chaque nouveau morceau, les couleurs changent ([`theme.js`](shared/theme.js)).

## Personnaliser

Bouton palette en haut à droite (ou touche `T`) :

- **Thèmes** : 9 thèmes intégrés (Indigo, Orchidée, Cerise, Cobalt, Lagon, Jade, Ambre, Menthe, Graphite) et « Auto »,
  qui change d'ambiance à chaque morceau. Tu peux créer tes propres thèmes (cinq couleurs libres, ou une seule couleur
  dont Iris déduit les autres, ou « Au hasard »), les modifier et les supprimer. Le texte et les mots chantés sont
  éclaircis automatiquement si une couleur choisie les rendait illisibles.
- **Fond** (Auto / Halos / Soie), **police** (Bricolage, Système, Arrondie, Serif, Mono) et **taille du texte** (70 à 140 %).
- **Synchronisation** : latence audio globale (Bluetooth, AirPlay) et réglage fin **mémorisé par morceau** (boutons − / +
  de la barre du haut, ou touches `[` / `]`).

- **Pochette** : le thème prend la couleur dominante de l'album en cours (Spotify ; sans pochette, retour au mode Auto).
- **Surligneur** (Aucun / Jaune / Couleur du thème) : une bande se remplit derrière le mot chanté.
- **Caler en un geste** (touche `C`) : appuie quand tu entends une ligne commencer, Iris règle le décalage du morceau.
- **Autre version des paroles** : passe à une autre version si celle-ci est décalée.
- **Partager un thème** : code `iris1:…` à copier / coller, pour échanger ses thèmes.
- **Mode étudiant** (touche `F`) : minuteur Pomodoro (travail / pause / séries, réglables), pastille en haut, notification
  à chaque changement de phase, paroles discrètes pendant le travail. Optionnel : le mode Concentration s'active via deux
  Raccourcis à créer une fois dans l'app Raccourcis (« Iris Concentration On » / « Iris Concentration Off »), car macOS
  ne permet pas à une app de l'activer seule.
- **Barre de menus** (macOS) : « ♪ titre — artiste » avec un menu rapide (style, thème, premier plan).

Les réglages sont enregistrés dans `settings.json` (dossier de données de l'app) et validés au chargement.

## Précision de la synchronisation

Spotify et Musique ne donnent la position qu'environ une fois par seconde. Iris avance avec sa propre horloge entre deux
relevés (`shared/clock.js`), lisse les relevés en faisant plus confiance aux plus rapides, recale d'un coup en cas de saut
ou de pause, et affiche chaque ligne un peu avant son horodatage (0,3 s en mode mots, 0,22 s en lignes : le temps que l'animation se voie). Spotify donne parfois une position périmée, toujours en retard et jamais en avance : Iris retient donc le meilleur des derniers relevés. Le rythme des mots d'une ligne est
déduit du rythme de la chanson elle-même. Une version LRCLIB dont la durée diffère de plus de 8 s de celle du morceau est
écartée (ses horodatages seraient décalés). `npm test` simule 3 minutes de lecture bruitée : écart moyen de l'horloge
≈ 17 ms, changements de ligne à l'horodatage à ±100 ms.

## Développer

Prérequis : Node.js 22+. L'app elle-même ne se lance en vrai que sur macOS.

```bash
cd app
npm install
npm start          # lance Iris (nécessite macOS pour lire Spotify / Musique)
npm run demo       # lance Iris avec le morceau de démonstration, sans lecteur de musique
npm test           # tests unitaires (parseur LRC, client LRCLIB, lecture du lecteur, réglages)
```

Le moteur d'affichage vit dans [`shared/`](shared) et est **copié** dans `app/src/renderer/shared/` et
`site/shared/` pour que l'app et le site restent autonomes. Après toute modification de `shared/` :

```bash
npm run sync       # à la racine : recopie shared/ vers l'app et le site
npm run sync:check # vérifie que les copies sont à jour (exécuté par la CI)
```

Aperçu du site en local :

```bash
npm run site       # http://localhost:8080
```

## Publier une version de l'app

Le `.dmg` est compilé par GitHub Actions sur un Mac ([`release.yml`](.github/workflows/release.yml)) :

1. Mets à jour `version` dans [`app/package.json`](app/package.json) (ex. `1.0.1`) et commite.
2. Crée et pousse le tag correspondant :
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
3. Le workflow compile un `Iris-macOS.dmg` **universel** (Apple Silicon + Intel), vérifie ses
   architectures, puis le publie dans les [Releases](../../releases).

Le site pointe vers `…/releases/latest/download/Iris-macOS.dmg` : le nom du fichier doit donc rester
`Iris-macOS.dmg` (défini dans [`electron-builder.yml`](app/electron-builder.yml)). On peut aussi tester la
compilation sans publier : onglet **Actions › Compiler l'app macOS › Run workflow**.

> **Dépôt privé** : les fichiers d'une Release d'un dépôt privé ne sont téléchargeables que par les
> personnes ayant accès au dépôt. Le bouton du site fonctionnera pour tout le monde une fois le dépôt public.
> D'ici là, le site affiche un message « première version en préparation ».

### Mises à jour de l'app installée

Iris lit les 10 dernières releases et propose la plus récente **dont le .dmg est déjà prêt** : pendant que GitHub compile
une version qui vient d'être publiée, l'app ne répond donc plus à tort « Iris est à jour ».

Iris vérifie les Releases GitHub 8 s après son lancement, puis toutes les 6 h (et à la demande :
menu **Iris › Rechercher les mises à jour…**). Si une version plus récente existe, un bandeau propose
**Mettre à jour** : l'app télécharge le `.dmg`, contrôle sa taille et son empreinte SHA-256, se ferme,
remplace `Iris.app` puis se relance toute seule ([`updater.js`](app/src/main/updater.js)).

- Une version n'est proposée que si elle est publiée (ni brouillon, ni préversion) et si son `.dmg`
  vient bien de ce dépôt. Pense à bien incrémenter `version` dans `app/package.json` à chaque Release.
- Le remplacement est maison (pas `electron-updater`) car Squirrel.Mac refuse de mettre à jour une app
  signée « ad hoc ». Limites tant qu'il n'y a pas de signature Developer ID : si `Applications` n'est pas
  modifiable, Iris ouvre le `.dmg` pour une installation à la main ; et macOS peut redemander
  l'autorisation « Automatisation » après une mise à jour.
- Les versions antérieures à celle qui contient ce système (1.0.0) doivent être réinstallées une fois.

### Signature et notarisation (optionnel)

Sans compte développeur Apple (99 $/an), l'app est signée « ad hoc » et **non notarisée** : macOS affiche
un avertissement au premier lancement, expliqué sur le site (section Installation). Pour s'en passer :

1. Rejoindre l'Apple Developer Program et créer un certificat *Developer ID Application*.
2. Ajouter en **secrets du dépôt** (jamais dans le code) : `CSC_LINK` (certificat `.p12` en base64),
   `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
3. Dans `electron-builder.yml`, remplacer `identity: "-"` par la signature réelle et activer
   `notarize: true`, puis transmettre ces secrets en variables d'environnement à l'étape de compilation.

## Déployer le site sur Netlify

1. Sur Netlify : **Add new site › Import an existing project**, choisir ce dépôt GitHub (privé ou public).
2. Rien à régler : [`netlify.toml`](netlify.toml) indique déjà le dossier publié (`site`), la commande de
   build et les en-têtes de sécurité. Aucune variable d'environnement n'est nécessaire.
3. Optionnel : brancher un nom de domaine. L'étape de build ajoute automatiquement les balises canonical /
   aperçu de partage avec l'adresse réelle du site.

Le site n'utilise ni cookie, ni outil d'analyse, ni service tiers : seule la lecture de la dernière version
(`api.github.com`) sort du domaine.

## Avant de rendre le dépôt public

- ✅ Aucun secret dans le dépôt (aucune clé d'API n'est nécessaire ; `.gitignore` exclut `.env`, certificats, etc.).
- ⚠️ **Choisir une licence** et ajouter un fichier `LICENSE` : sans licence, le code reste « tous droits réservés ».
- ⚠️ Le nom du dépôt (`kaanard-g/appli-mac-iris`) apparaît dans les liens de téléchargement du site
  ([`site/index.html`](site/index.html), attribut `data-repo` du `<body>`). À mettre à jour si le dépôt est renommé.
- Vérifier le contenu de l'historique Git avant de passer en public (rien de sensible n'y a été ajouté).

## Dépannage

- **« Iris ne peut pas être ouverte »** : voir la section *Installation* du site (Réglages Système › Confidentialité et sécurité › Ouvrir quand même), ou :
  `xattr -dr com.apple.quarantine /Applications/Iris.app`
- **Pas de paroles / « Autorise Iris à lire ta musique »** : Réglages Système › Confidentialité et sécurité › Automatisation, activer Spotify / Musique sous Iris.
- **Paroles décalées** : ajuster avec les boutons − / + (ou `[` / `]`).

## Crédits

- Paroles : [LRCLIB](https://lrclib.net) — elles restent la propriété de leurs ayants droit.
- Police : [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), licence SIL OFL 1.1 ([`shared/fonts/OFL.txt`](shared/fonts/OFL.txt)).
- [Electron](https://www.electronjs.org) et [electron-builder](https://www.electron.build).

Iris est un projet indépendant, non affilié à Spotify ni à Apple.
