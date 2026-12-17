<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-fr-dark.png">
    <img src="docs/images/banner-fr.png" alt="🎁 Cagnotte de Noël — qui doit combien à qui pour les cadeaux de Noël, avec des cadeaux invisibles pour leurs destinataires" width="100%">
  </picture>
</h1>

[English](README.md) · **Français** · [Español](README.es.md)

Qui doit combien à qui pour les cadeaux de Noël de la famille — avec des cadeaux **invisibles pour leurs destinataires**.

Chacun achète des cadeaux pour les autres, certains participent à l'un mais pas à l'autre, et personne n'a envie de faire les comptes.
Les applis de partage de dépenses ne savent pas cacher une dépense à une partie du groupe. Celle-ci, si.

- Une personne crée un espace, liste la famille et partage un lien.
- Chacun choisit son nom, se crée un code à 4 chiffres, ajoute les cadeaux qu'il a achetés et déclare à quoi il participe.
- L'appli calcule qui doit quoi. Un cadeau, son prix et ses participants sont invisibles pour ses destinataires.

L'interface existe en français, anglais et espagnol. Pas de compte, pas d'e-mail, pas de pistage, aucune dépendance.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hidden-gifts-fr-dark.png">
  <img src="docs/images/hidden-gifts-fr.png" alt="Marc voit l'écharpe en cachemire qu'il a achetée pour Claire, et qui participe ; l'écran de Claire n'en montre aucune trace" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screens-fr-dark.png">
  <img src="docs/images/screens-fr.png" alt="Trois écrans : la liste des cadeaux avec les participations, l'ajout d'un cadeau caché à certaines personnes, et qui doit quoi à qui" width="100%">
</picture>

## Lancer

```sh
docker compose up -d --build
# → http://localhost:3000
```

Les données sont dans le volume Docker `noel-data` (un seul fichier SQLite). Pour ouvrir à la famille, mettez l'appli derrière
un reverse proxy **en HTTPS** : les codes transitent dans les requêtes. Le dossier [`deploy/swag-example`](deploy/swag-example)
contient une configuration prête à l'emploi derrière [SWAG](https://docs.linuxserver.io/general/swag/).

## Fonctionnement

- **Créer un espace** : nom, liste des personnes, « qui es-tu », ton code. Tu reçois le lien à partager et tu deviens **l'organisateur**.
- **Rejoindre** : on ouvre le lien, on choisit son nom, on se crée un code à 4 chiffres. Les membres ne peuvent pas ajouter de personne.
- **Cadeaux** : n'importe qui ajoute un cadeau (quoi, combien, pour qui, payé par qui).
  Les destinataires ne le voient pas : le filtrage se fait **côté serveur**, et un cadeau caché répond 404 comme un cadeau inexistant.
- **Visibilité par cadeau** : *tout le monde*, *tout le monde sauf…* (par exemple la sœur, pour un cadeau à la belle-famille) ou *seulement…*.
  Les payeurs et le créateur voient toujours le cadeau, et on ne peut pas le masquer à quelqu'un qui y participe.
- **Une personne ajoutée en cours de route** ne voit aucun cadeau saisi avant son arrivée, tant que le créateur ou un payeur ne le lui ouvre pas.
- **Chacun déclare lui-même sa participation**, en **montant** (« je mets 20 € ») ou en **pourcentage** (« 25 % du prix »).
  Personne ne fixe la part d'un autre.
- **Ce que personne ne couvre reste à la charge du payeur.** Une barre montre qui paie quoi au final. Impossible de dépasser le prix.
- **Payé à plusieurs** : chaque payeur indique ce qu'il a avancé. Les participations sont dues aux payeurs au prorata,
  et le non-couvert leur revient de la même façon. Un payeur ne déclare jamais de participation en plus : avoir avancé, c'est déjà participer.
- Le payeur peut **verrouiller** un cadeau une fois que tout le monde s'est positionné, et retirer la participation de quelqu'un (sans pouvoir la fixer).
- **Comptes**, deux modes au choix de l'organisateur :
  - *entre deux personnes* (par défaut) : tu ne rembourses que ceux avec qui tu as partagé un cadeau, dettes croisées compensées ;
  - *simplifié* : moins de virements, mais peut laisser deviner un cadeau caché.
- **Organisateur** : ajoute, renomme ou supprime des personnes et réinitialise un code oublié. Aucun accès aux cadeaux cachés :
  lui non plus ne voit pas ceux qui lui sont destinés.

### Ce que ça protège, honnêtement

- Le code à 4 chiffres empêche les membres de la famille de se faire passer les uns pour les autres. Après 5 mauvais codes, le compte est bloqué pour un délai croissant.
- Celui qui héberge le serveur peut lire la base. Cacher les cadeaux protège les membres entre eux, pas de l'hébergeur.
- Le lien d'un espace est son seul « mot de passe » pour voir la liste des prénoms : ne le partagez qu'avec la famille.

## L'organisateur a oublié son code

Personne ne peut le réinitialiser depuis l'appli. Sur le serveur, retrouver son identifiant puis effacer son code
(il en choisira un nouveau à sa prochaine connexion — à faire juste avant qu'il se reconnecte) :

```sh
docker exec noel node -e "const {DatabaseSync}=require('node:sqlite'); console.table(new DatabaseSync('/data/noel.db').prepare('SELECT p.id, p.name, s.name AS space FROM space_admins a JOIN people p ON p.id = a.person_id JOIN spaces s ON s.id = a.space_id').all())"
docker exec noel node -e "const {DatabaseSync}=require('node:sqlite'); console.log(new DatabaseSync('/data/noel.db').prepare('UPDATE people SET pin_hash = NULL WHERE id = ?').run(Number(process.argv[1])))" ID
```

(`noel` est le nom du conteneur ; avec le `docker-compose.yml` par défaut, utilisez plutôt `docker compose exec noel …`.)

## Développement

Zéro dépendance : Node ≥ 23.4 (`node:http` + `node:sqlite`), JavaScript sans framework dans le navigateur, aucune étape de build.

```sh
node server.js                            # PORT=3000, DATA_DIR=./data
BASE=http://localhost:3000 node test.js   # test de bout en bout, crée son propre espace
```

- [`server.js`](server.js) : API, règles de visibilité, comptes. Les erreurs sont renvoyées sous forme de codes, jamais de phrases.
- [`public/app.js`](public/app.js) : l'interface. [`public/i18n.js`](public/i18n.js) : tous les textes, en trois langues.
- [`test.js`](test.js) : test de bout en bout, surtout sur ce qui doit rester caché. Il vérifie aussi que les trois langues ont les mêmes clés.

Les commentaires du code sont en français. Pour ajouter une langue, ajoutez un dictionnaire dans `public/i18n.js` et son code dans `LANGS`.

## Licence

[MIT](LICENSE)
