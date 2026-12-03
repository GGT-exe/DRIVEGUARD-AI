# Guía de prueba: DriveGuard AI en el celular con GPS y alertas

## Qué hay nuevo

Es **US-02 (GPS continuo) y US-03 (frenadas bruscas y aceleraciones repentinas) funcionando con el celular real**;
antes solo funcionaban con el simulador. No se necesita instalar ninguna aplicación ni pagar una API:

| Qué | Cómo lo hace el celular | Tecnología (gratis, ya viene en el navegador) |
|---|---|---|
| Dónde estás y las calles | GPS del teléfono | Geolocalización del navegador + mapa de OpenStreetMap |
| Nombre de la calle y el barrio | Coordenadas → dirección | OpenStreetMap Nominatim |
| Velocidad y ruta | GPS, cada segundo | Geolocalización del navegador |
| Frenada brusca / aceleración repentina | **Acelerómetro** del teléfono; el GPS confirma si la velocidad bajó (frenada) o subió (arranque) | Sensor de movimiento del navegador (DeviceMotion) |
| Exceso de velocidad | Velocidad del GPS contra el límite configurado | — |
| Foto de la emergencia (US-05) | **Cámaras delantera y trasera** del teléfono: en cada frenada, aceleración repentina o exceso de velocidad se enciende la delantera (foto del conductor) y luego la trasera (foto de la vía); las dos fotos llegan unidas en una sola imagen | Cámara del navegador (getUserMedia) |

- **«Mi viaje» (rol conductor):** al abrir la pantalla ya muestra **«Estás en: calle, barrio, ciudad»** y el punto
  azul «Estás aquí» en el mapa. Al pulsar **Iniciar viaje** envía velocidad, ubicación y eventos al servidor.
- **Sin falsas alarmas por huecos:** el detector separa la fuerza vertical (huecos, policías acostados) de la
  horizontal (frenar o acelerar) y exige que dure un momento, así que un golpe al teléfono tampoco cuenta.
  Si el vehículo está detenido (menos de 8 km/h), los movimientos se ignoran: son del teléfono en la mano.
- Si el navegador no entrega el acelerómetro, la pantalla lo dice («Solo GPS») y calcula las frenadas con la
  velocidad del GPS (menos preciso).
- **Alertas en vivo en el celular:** exceso de velocidad, frenada brusca y aceleración repentina aparecen arriba
  en grande, el teléfono vibra y quedan en la lista del viaje.
- **Supervisor / administrador en el computador:** la pestaña **Mapa** se actualiza sola cada 15 s y muestra el
  recorrido que está enviando el celular; las alertas llegan a **Alertas** y a la campana.
- **Botón «Probar alerta»:** simula una frenada brusca para probar sin conducir de forma peligrosa.
- **Eventos marcados en el mapa:** cada frenada brusca, aceleración repentina o exceso de velocidad queda como un punto de color en el lugar donde ocurrió (verde leve, naranja moderado, rojo grave).
- **El viaje no se pierde:** si se cambia de pestaña o el celular recarga la página, al volver el viaje se retoma solo con la ruta y las marcas guardadas. El tramo en que la pantalla estuvo fuera no se registra (ningún navegador lo permite).
- **GPS filtrado:** se descartan las lecturas con más de 50 m de error y los saltos imposibles (más de 200 km/h), la ruta se suaviza con un filtro de Kalman y se ignora el «temblor» con el vehículo quieto. Además, la ruta se **ajusta a las calles** con OSRM (OpenStreetMap), para que no pase por encima de edificios.
- **Una frenada, una alerta:** entre dos eventos se esperan 10 segundos (en la prueba real del 27/11 una frenada larga contó dos veces).
- **Mis viajes (conductor):** sus viajes con la ruta, los eventos, la distancia, la duración y el nivel de seguridad. Se buscan por fecha, se eligen de la lista y se pueden ocultar sin borrarlos (pestaña «Ocultos» para mostrarlos de nuevo).
- **Colores de los eventos:** un color por tipo (frenada rojo, aceleración azul, exceso morado) y un tono por gravedad (claro = leve, oscuro y más grande = grave), con leyenda debajo de cada mapa.
- **Puntos en el mapa en vivo:** cada evento se marca en «Mi viaje» unos segundos después de la alerta; si el aviso en vivo se pierde, la página vuelve a leer los eventos del servidor cada 20 s.
- **Roles:** el conductor no ve el Mapa de incidentes de la flota; quien se registra desde el login queda como conductor y los demás roles los crea un administrador.

> ⚠️ Los celulares **solo permiten usar el GPS en páginas https://**. Por eso la prueba se hace con el dashboard
> publicado en Render, no con `localhost` ni con la IP del computador.

---

## 1. Preparación (hoy, una sola vez)

### 1.1 Backend en Render con el código nuevo
1. Render → **driveguard-backend** → **Settings → Build & Deploy → Branch**: debe decir `feature/HU01-preparacion-entorno`.
2. **Manual Deploy → Deploy latest commit**. Espera a que diga *Live* (al arrancar crea solo las tablas nuevas).
3. Comprueba en el navegador: `https://driveguard-backend-4uk5.onrender.com/` debe decir *DriveGuard API activa*.

### 1.2 Publicar el dashboard con https (gratis)
Render → **New → Static Site** → elige el repositorio `DRIVEGUARD-AI`:

| Campo | Valor |
|---|---|
| Branch | `feature/HU01-preparacion-entorno` |
| Root Directory | `frontend` |
| Build Command | `npm install && npm run build` |
| Publish Directory | `dist` |
| Environment → `VITE_API_URL` | `https://driveguard-backend-4uk5.onrender.com` |

Después de crearlo: **Redirects/Rewrites** → agrega `Source: /*`, `Destination: /index.html`, `Action: Rewrite`.
(Si usas *Blueprint*, `render.yaml` ya trae este sitio como `driveguard-frontend`.)

Anota la dirección que te da Render, por ejemplo `https://driveguard-frontend.onrender.com`.

### 1.3 Permitir que el dashboard hable con el backend
Render → **driveguard-backend → Environment → `CORS_ORIGIN`**:
```
https://driveguard-frontend.onrender.com,http://localhost:5173
```
(con la dirección real del paso 1.2). Guarda: el backend se reinicia solo.

### 1.4 Usuarios para la prueba
- **Conductor:** en el celular, en el login, *Crear una cuenta nueva*. Esa cuenta queda con rol conductor.
- **Administrador o supervisor:** el que ya usas en el computador (o créalo desde *Usuarios*).

### 1.5 (Recomendado) Bajar el límite de velocidad para la prueba
Para ver la alerta de exceso **sin ir rápido**: en el computador, como administrador, **Umbrales → Límite de velocidad = 10 km/h** y guarda.
Al terminar la prueba vuelve a ponerlo en **80**.

---

## 2. Prueba en el celular (conductor)

1. Abre la dirección https del paso 1.2 en **Chrome (Android)** o **Safari (iPhone)** y entra con la cuenta de conductor. Se abre **Mi viaje**.
2. El navegador pregunta por la ubicación → **Permitir**. Sin iniciar nada, debe aparecer **«Estás en: …, Ocaña»** y el punto azul en tu posición real.
3. Pulsa **Iniciar viaje**. El navegador pregunta por la **cámara** → **Permitir**. En iPhone aparece otra pregunta por el **sensor de movimiento** → **Permitir**.
4. Revisa la línea **Sensores**: debe decir **«Acelerómetro + GPS»**. Suben las **lecturas enviadas** y la precisión del GPS (ideal < 30 m). La línea **Cámara** debe decir **«Lista»**: la cámara queda apagada y solo se enciende un instante para la foto de cada evento (así el celular no se calienta).
5. Pon el teléfono **fijo en un soporte** y ve en un vehículo **como pasajero** (que conduzca otra persona): el mapa te sigue y dibuja la ruta en verde. «Fuerza» muestra en vivo lo que mide el acelerómetro.
6. **Frenada real (segura):** a baja velocidad (20–30 km/h), en una calle sin tráfico, que el conductor frene con firmeza. Debe aparecer **una** alerta «Frenada brusca» y sumar 1 en «evento(s)». Pasar por un hueco **no** debe generar alerta.
7. **Sin vehículo:** el botón **Probar alerta** simula una frenada: la línea Cámara dice un momento «Tomando las fotos (conductor y vía)…», aparece en rojo «Frenada brusca (con foto)», el teléfono vibra, se ve en pequeño la foto tomada y la línea Cámara suma «1 foto(s) enviada(s) al supervisor». Con el límite en 10 km/h (paso 1.5), al pasarlo también llega «Exceso de velocidad … (con foto)».
   - **Foto en el computador:** con otra persona conectada como supervisor o administrador en la pestaña **Cámara**, la foto aparece arriba, en «Fotos de emergencia de la flota», marcada en rojo como nueva y sin recargar. Al tocarla se ve en grande.
8. Con el límite en 10 km/h (paso 1.5) debe aparecer «Exceso de velocidad» al pasar de 10 km/h. Cada evento debe quedar marcado en el mapa de «Mi viaje» (rojo frenada, azul aceleración, morado exceso; más oscuro cuanto más grave).
9. Pulsa **Finalizar viaje** al terminar.
10. **Revisa el viaje en «Mis viajes»:** búscalo por fecha y elígelo; debe verse la ruta completa, cada evento marcado con su color, la distancia, la duración y el nivel de seguridad. Prueba **Ocultar este viaje** y luego **Ocultos → Mostrar de nuevo**.

**Sobre la ruta en el mapa:** con el GPS real, la línea verde sigue las calles por donde de verdad pasa el vehículo, porque cada punto es una posición medida cada segundo. Puede verse corrida unos metros (la precisión del GPS es de 5 a 30 m, peor entre edificios altos o bajo techo) y en una curva cerrada se ve como tramos rectos cortos. En las pruebas con datos simulados la línea cruzaba casas porque los puntos se inventaban en línea recta; eso no pasa con el GPS del teléfono.

> Nunca hagas maniobras bruscas para probar: usa el botón **Probar alerta** o una frenada firme a baja velocidad en una vía sin tráfico, siempre con otra persona al volante.

**Importante:** deja la pantalla de Mi viaje abierta. Si bloqueas el teléfono o cambias de aplicación, el navegador deja de enviar la ubicación (es una limitación de todos los navegadores: una página web no puede usar el GPS ni los sensores cuando no está en pantalla; solo una aplicación instalada en el celular puede hacerlo). El viaje no se pierde: al volver, o si el celular recarga la página, se retoma solo con la ruta y las marcas guardadas; solo falta el tramo en que la pantalla estuvo fuera.

## 3. Prueba en el computador (supervisor / administrador)

1. Abre la misma dirección https y entra como administrador o supervisor.
2. **Mapa:** con «Actualizar solo cada 15 s» marcado, aparece el recorrido del conductor con sus incidentes.
3. **Alertas** y la **campana**: llegan las alertas en vivo del celular.
4. **Historial:** filtra por el conductor para ver los incidentes guardados.

---

## 4. Si algo falla

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| «El GPS solo funciona si la página se abre con https://» | Abriste `http://` o la IP del PC | Usa la dirección https de Render |
| «Diste No permitir a la ubicación» | Se negó el permiso | Ajustes del navegador → Configuración de sitios → Ubicación → Permitir para la página |
| Precisión de cientos de metros | GPS sin señal (bajo techo) | Sal a un lugar abierto; activa «Ubicación de alta precisión» en el teléfono |
| Lecturas «fallidas» | Backend dormido o sin el código nuevo | Espera 1 minuto; revisa que el último deploy esté *Live* |
| No inicia sesión / «No se pudo conectar» | `CORS_ORIGIN` sin la dirección del dashboard | Paso 1.3 |
| «Solo un usuario con rol conductor puede registrar viajes» | Entraste con otro rol | Usa la cuenta de conductor en el celular |
| El mapa del PC no muestra la ruta | Aún no llegan puntos o pasaron < 15 s | Pulsa **Actualizar** |
| «Sensores: Solo GPS» en iPhone | No se dio permiso al sensor de movimiento | Ajustes → Safari → «Movimiento y orientación» activado; recarga y vuelve a iniciar el viaje |
| «Estás en» muestra solo números | El servicio de direcciones no respondió | No afecta las alertas; el mapa sigue mostrando la calle |
| Frenadas que no detecta | Teléfono suelto o frenada muy suave (< 3 m/s²) | Usa un soporte fijo; el umbral se cambia en **Umbrales → Frenada brusca** |

## 5. Ejecutarlo en el computador (opcional)

0. **Usa una sola copia del proyecto y que esté al día.** Si abres en VS Code otra carpeta (por ejemplo `C:\proyecto\DRIVEGUARD-AI`), actualízala antes con `git pull` en la rama `feature/HU01-preparacion-entorno`.
1. `backend/.env` → `DATABASE_URL` debe ser la **External Database URL** de Render (Render → driveguard-db → Connect → External). La interna (`dpg-…-a` sin dominio) solo funciona dentro de Render; si la dejas, el backend lo avisa al arrancar.
2. Backend: `cd backend` → `npm install` → `npm start` (prepara la base y arranca en el puerto 4000). Para desarrollar: `npm run dev` (se reinicia solo al guardar).
3. Frontend con el backend **local**: `cd frontend` → `npm install` → `npm run dev:local` → `http://localhost:5173`.
   Frontend con el backend **de Render**: `npm run dev`.
4. En el computador, «Mi viaje» funciona en `localhost` con la ubicación aproximada del PC; para GPS real usa el celular con la dirección https.

## 6. Recuperar una contraseña olvidada

- En el login: **¿Olvidaste tu contraseña?** → correo → llega un código de 6 dígitos (vence en 15 minutos) → código + contraseña nueva.
- Para que el correo salga en la versión publicada, en Render → driveguard-backend → Environment deben estar `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` (y opcional `SMTP_PORT`, `SMTP_FROM`). Con Gmail: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, y en `SMTP_PASS` una **contraseña de aplicación** de Google (no la contraseña normal).
- Sin correo configurado: el administrador entra a **Usuarios → Nueva contraseña** y se la asigna a la persona.
- En el computador, sin correo configurado, la pantalla muestra el código directamente para poder probar.

> Los simuladores (`simulator/`) usan un recorrido y un conductor fijos de la base anterior. Para la prueba de mañana no se necesitan: el celular reemplaza al simulador.
