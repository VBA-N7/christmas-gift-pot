<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-es-dark.png">
    <img src="docs/images/banner-es.png" alt="🎁 Bote de Navidad — quién debe cuánto a quién por los regalos de Navidad, con regalos invisibles para sus destinatarios" width="100%">
  </picture>
</h1>

[English](README.md) · [Français](README.fr.md) · **Español**

Quién debe cuánto a quién por los regalos de Navidad de la familia — con regalos **invisibles para sus destinatarios**.

Cada uno compra regalos para los demás, algunos participan en uno pero no en otro, y nadie tiene ganas de hacer las cuentas.
Las aplicaciones para repartir gastos no saben ocultar un gasto a una parte del grupo. Esta sí.

- Una persona crea un espacio, apunta a la familia y comparte un enlace.
- Cada uno elige su nombre, se crea un código de 4 cifras, añade los regalos que ha comprado y declara en cuáles participa.
- La aplicación calcula quién debe qué. Un regalo, su precio y sus participantes son invisibles para sus destinatarios.

La interfaz está disponible en español, inglés y francés. Sin cuentas, sin correo electrónico, sin rastreo y sin dependencias.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hidden-gifts-es-dark.png">
  <img src="docs/images/hidden-gifts-es.png" alt="Marc ve la bufanda de cachemira que ha comprado para Claire, y quién participa; en la pantalla de Claire no hay ni rastro de ella" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screens-es-dark.png">
  <img src="docs/images/screens-es.png" alt="Tres pantallas: la lista de regalos con las participaciones, añadir un regalo oculto a ciertas personas, y quién debe qué a quién" width="100%">
</picture>

## Ponerlo en marcha

```sh
docker compose up -d --build
# → http://localhost:3000
```

Los datos se guardan en el volumen de Docker `noel-data` (un único archivo SQLite). Para abrirlo a la familia, ponlo detrás de
un proxy inverso **con HTTPS**: los códigos viajan en las peticiones. La carpeta [`deploy/swag-example`](deploy/swag-example)
contiene una configuración lista para usar detrás de [SWAG](https://docs.linuxserver.io/general/swag/).

## Cómo funciona

- **Crear un espacio**: nombre, lista de personas, quién eres, tu código. Recibes el enlace para compartir y pasas a ser el **organizador**.
- **Unirse**: se abre el enlace, se elige el nombre y se crea un código de 4 cifras. Los miembros no pueden añadir personas.
- **Regalos**: cualquiera añade un regalo (qué, cuánto, para quién, quién lo ha pagado).
  Los destinatarios no lo ven: el filtrado se hace **en el servidor**, y un regalo oculto responde 404 igual que uno que no existe.
- **Visibilidad por regalo**: *todos*, *todos menos…* (por ejemplo tu hermana, para un regalo a la familia política) o *solo…*.
  Los pagadores y el creador siempre ven el regalo, y no se puede ocultar a alguien que participa en él.
- **Una persona añadida más tarde** no ve ningún regalo introducido antes de su llegada, hasta que el creador o un pagador se lo abra.
- **Cada uno declara su propia participación**, como **importe** («pongo 20 €») o como **porcentaje** («el 25 % del precio»).
  Nadie fija la parte de otro.
- **Lo que nadie cubra queda a cargo del pagador.** Una barra muestra quién paga qué al final. No se puede superar el precio.
- **Pagado entre varios**: cada pagador indica lo que ha adelantado. Las participaciones se deben a los pagadores en proporción,
  y lo no cubierto se reparte igual. Un pagador nunca declara una participación adicional: haber adelantado dinero ya es participar.
- El pagador puede **bloquear** un regalo cuando todos se hayan decidido, y quitar la participación de alguien (pero nunca fijarla).
- **Cuentas**, dos modos a elección del organizador:
  - *entre dos personas* (por defecto): solo devuelves dinero a quienes han compartido un regalo contigo, compensando las deudas cruzadas;
  - *simplificado*: menos transferencias, pero puede delatar un regalo oculto.
- **Organizador**: añade, renombra o elimina personas y restablece un código olvidado. Sin acceso a los regalos ocultos:
  tampoco ve los que son para él.

### Qué protege, sinceramente

- El código de 4 cifras impide que los miembros de la familia se hagan pasar unos por otros. Tras 5 códigos erróneos, la cuenta se bloquea durante un tiempo creciente.
- Quien aloja el servidor puede leer la base de datos. Ocultar los regalos protege a los miembros entre sí, no frente al anfitrión.
- El enlace de un espacio es su única «contraseña» para ver la lista de nombres: compártelo solo con la familia.

## El organizador ha olvidado su código

Nadie puede restablecerlo desde la aplicación. En el servidor, busca su identificador y borra su código
(elegirá uno nuevo la próxima vez que entre — hazlo justo antes de que vuelva a entrar):

```sh
docker exec noel node -e "const {DatabaseSync}=require('node:sqlite'); console.table(new DatabaseSync('/data/noel.db').prepare('SELECT p.id, p.name, s.name AS space FROM space_admins a JOIN people p ON p.id = a.person_id JOIN spaces s ON s.id = a.space_id').all())"
docker exec noel node -e "const {DatabaseSync}=require('node:sqlite'); console.log(new DatabaseSync('/data/noel.db').prepare('UPDATE people SET pin_hash = NULL WHERE id = ?').run(Number(process.argv[1])))" ID
```

(`noel` es el nombre del contenedor; con el `docker-compose.yml` por defecto, usa `docker compose exec noel …`.)

## Desarrollo

Cero dependencias: Node ≥ 23.4 (`node:http` + `node:sqlite`), JavaScript sin framework en el navegador y sin paso de compilación.

```sh
node server.js                            # PORT=3000, DATA_DIR=./data
BASE=http://localhost:3000 node test.js   # prueba de extremo a extremo, crea su propio espacio
```

- [`server.js`](server.js): API, reglas de visibilidad y cuentas. Los errores se devuelven como códigos, nunca como frases.
- [`public/app.js`](public/app.js): la interfaz. [`public/i18n.js`](public/i18n.js): todos los textos, en tres idiomas.
- [`test.js`](test.js): prueba de extremo a extremo, sobre todo de lo que debe permanecer oculto. También comprueba que los tres idiomas tienen las mismas claves.

Los comentarios del código están en francés. Para añadir un idioma, añade un diccionario en `public/i18n.js` y su código en `LANGS`.

## Licencia

[MIT](LICENSE)
