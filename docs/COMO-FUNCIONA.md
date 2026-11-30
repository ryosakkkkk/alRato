# Cómo funciona alRato: las máquinas, la IA y el APK

Este documento explica qué aparato hace cada parte del trabajo, qué viaja por internet y cómo funciona la app de Android. Describe el código de este repositorio, que es la versión del concurso. Cada dato técnico sale de un archivo del repositorio, salvo el tiempo típico de leer una foto (ver [Fuentes](#fuentes)).

## 1. En un minuto

- **alRato no tiene servidor propio.** Es una página web instalable (PWA). Firebase Hosting solo entrega sus archivos; tus fotos y apuntes viven en tu celular o computadora.
- **Tu equipo hace casi todo, sin IA.** La cámara toma la foto, y el procesador (CPU) la guarda, decide dónde corre cada tarea, comprueba la respuesta con aritmética, dibuja la animación, recuerda qué te cuesta y programa tus repasos.
- **La IA pesada corre en los centros de datos de Google.** Los modelos Gemini leen la foto, organizan el apunte y resuelven el ejercicio. alRato llega a ellos solo a través de Firebase AI Logic, y App Check comprueba que quien llama es la app de verdad.
- **En una computadora con Chrome y hardware suficiente,** Gemini Nano corre dentro de Chrome, en la GPU o en la CPU, y hace las tareas cortas sin enviar nada.
- **Nada va a la nube sin tu permiso, y un apunte privado nunca sale.** Cada respuesta trae un recibo que dice dónde se hizo y cuántos bytes salieron, y el propio navegador cuenta los pedidos que salieron a la nube.
- **El APK de Android es una ventana de Chrome a la misma web** (una Trusted Web Activity). Pesa unos 1,1 MB, no trae IA ni el código de la app, y se actualiza cuando se publica la web.
- **En el celular, la IA corre en la nube:** Chrome para Android no ofrece Gemini Nano a las páginas web.

## 2. Las piezas

El trabajo se reparte entre tu equipo (celular o computadora), el navegador que corre en él y la nube de Google. Entre tu equipo y Google no hay ningún servidor de alRato.

```mermaid
flowchart TB
    subgraph Equipo["Celular o computadora del estudiante"]
        direction TB
        Cam["Cámara"]
        subgraph Nav["Navegador (en el APK, Chrome)"]
            direction TB
            App["alRato en JavaScript, corre en la CPU<br/>cola, router, verificador, dibujo,<br/>memoria del estudiante, repasos"]
            DB[("IndexedDB, en el almacenamiento<br/>fotos, apuntes, soluciones,<br/>tarjetas, recibos")]
            SW["Service worker<br/>copia de la app para abrir sin red"]
            Nano["Gemini Nano por la Prompt API<br/>GPU o CPU, solo Chrome de computadora"]
        end
    end
    subgraph Google["Nube de Google: Firebase"]
        direction TB
        Hosting["Firebase Hosting, CDN<br/>alrato-e3564.web.app"]
        RC["Remote Config<br/>modelos y límites"]
        AC["App Check<br/>con reCAPTCHA Enterprise"]
        AIL["Firebase AI Logic<br/>firebasevertexai.googleapis.com"]
        Gemini["Modelos Gemini<br/>centros de datos de Google"]
        Sync[("Auth y Firestore<br/>opcional, apagado")]
    end
    Cam --> App
    App <--> DB
    App -- "en el equipo: no sale nada" --> Nano
    Hosting -- "archivos de la app" --> SW
    SW --> App
    RC -. "ajustes" .-> App
    App -- "pide un token" --> AC
    App -- "foto o texto, con tu permiso,<br/>nunca apuntes privados" --> AIL
    AC -. "valida el token" .-> AIL
    AIL --> Gemini
    DB -. "solo si activas sincronizar,<br/>nunca privados" .-> Sync
```

**Versión en texto** (para visores sin Mermaid):

```text
CELULAR O COMPUTADORA DEL ESTUDIANTE
  Cámara ──► Navegador (en el APK, Chrome)
               ├─ alRato en JavaScript, en la CPU: cola, router,
               │  verificador, dibujo, memoria del estudiante, repasos
               ├─ IndexedDB, en el almacenamiento: fotos, apuntes,
               │  soluciones, tarjetas de práctica, recibos
               ├─ Service worker: copia de la app para abrir sin red
               └─ Gemini Nano, en la GPU o la CPU: solo Chrome de
                  computadora con hardware suficiente; no envía nada
                          │
                          │  internet (Wi-Fi o datos), solo cuando hace falta
                          ▼
NUBE DE GOOGLE (FIREBASE)
  Firebase Hosting (CDN) ........... entrega los archivos de la app
  Remote Config .................... nombres de modelos y límites
  reCAPTCHA Enterprise + App Check . prueban que quien llama es alRato
  Firebase AI Logic ................ recibe cada pedido y lo pasa a Gemini
  Modelos Gemini ................... leen la foto, organizan y resuelven
  Auth + Firestore (opcional) ...... sincronizan tus apuntes no privados
```

### Qué corre dónde

| Tarea | Dónde corre | Modelo o código | Qué sale del equipo |
|---|---|---|---|
| Tomar la foto y recortarla al marco | Tu equipo: cámara y navegador | `src/ui/CaptureScreen.tsx`, `src/core/image.ts` | Nada |
| Guardar fotos, apuntes y progreso | Almacenamiento de tu equipo (IndexedDB) | `src/core/db.ts` | Nada |
| Elegir la ruta de cada tarea | Tu equipo (CPU) | `src/ai/router.ts`, sin modelo | Nada |
| Leer la foto | Nube; con datos móviles y Gemini Nano listo, tu computadora | Gemini `model_vision` | La foto (JPEG, lado mayor de hasta 1600 px), las instrucciones y tu comentario |
| Organizar el apunte | Nube; sin nube, Gemini Nano o espera | Gemini `model_text` | El texto leído (hasta 2400 caracteres) y tu comentario |
| Buscar apuntes relacionados | Tu equipo | `src/core/retrieval.ts`, sin modelo | Nada; después viajan solo los fragmentos elegidos |
| Resolver el ejercicio | Nube; sin nube, Gemini Nano o espera | Gemini `model_reasoning`: gemini-3.5-flash-lite (con razonamiento alto) | El ejercicio, tu comentario, hasta 5 nombres de conceptos de tu historial y hasta 3 fragmentos de 260 caracteres de apuntes no privados. Nunca la foto |
| Comprobar la respuesta | Tu equipo (CPU) | `src/core/verifier.ts`, sin modelo | Nada |
| Corregir un error demostrado | Nube, una sola vez | Gemini `model_repair`: escala a gemini-3.5-flash, un modelo más fuerte | Lo mismo que al resolver, más lo que falló y el intento anterior (hasta 1500 caracteres) |
| Dibujar la solución como un video | Tu equipo | `src/ui/SolutionSteps.tsx`, `src/ui/Board.tsx`, `src/ui/Visuals.tsx`, sin modelo | Nada |
| Pistas y ayudas cortas | Gemini Nano si está listo; si no, la nube | Gemini Nano o `model_text` | Con Gemini Nano, nada; en la nube, el apunte, las pistas anteriores, tu historial y los fragmentos |
| Recordar qué te cuesta | Tu equipo | `src/core/learner.ts`, sin modelo | Solo nombres de conceptos, dentro de un pedido permitido |
| Programar la práctica | Tu equipo | `src/core/srs.ts`, sin modelo | Nada |
| Recibos y contador diario | Tu equipo | `src/ai/engine.ts`, tabla `usage` | Nada |
| Probar que llama la app real | Navegador y Google | App Check con reCAPTCHA Enterprise | Lo que reCAPTCHA evalúa del navegador; ningún apunte |
| Sincronizar (opcional, apagado) | Firestore | `src/firebase/sync.ts` | Foto, miniatura, texto, comentario, etiquetas y conceptos de los apuntes no privados |

### Qué viaja por internet, y a dónde

1. **Los archivos de la app**, desde Firebase Hosting (`alrato-e3564.web.app`): la primera vez y cuando hay una versión nueva. Después los sirve el service worker desde tu equipo.
2. **Los ajustes**, desde Remote Config (`firebaseremoteconfig.googleapis.com`, junto con Firebase Installations): como mucho una vez por hora y con 6 s de espera máxima. Sin red valen los valores del código.
3. **La prueba de que es alRato:** reCAPTCHA Enterprise (`www.google.com/recaptcha`) evalúa el navegador y App Check (`content-firebaseappcheck.googleapis.com`) entrega un token que se renueva solo. No lleva apuntes.
4. **Cada tarea en la nube:** un pedido `generateContent` a Firebase AI Logic (`firebasevertexai.googleapis.com`) con ese token, y otro si entra un modelo de respaldo o la corrección. AI Logic lo pasa al modelo Gemini y devuelve la respuesta en JSON. No hay clave de la API de Gemini en tu equipo.
5. **Solo si activas la sincronización:** el inicio de sesión con Google y Firestore.
6. **Gemini Nano**, si lo descargas: lo baja Chrome una sola vez, cuando tocas **Descargar IA local**.

## 3. El viaje de una foto

El caso más común: un ejercicio fotografiado en un celular, o en una computadora sin Gemini Nano, con el permiso para la nube ya dado. Las diferencias con Gemini Nano o con un apunte privado están al final.

1. **Abres la cámara** (tu equipo). alRato pide al navegador la cámara trasera, a 1920 × 1080 si se puede. La primera vez el permiso se pide ahí mismo, con una línea que explica para qué. No sale nada.
2. **Disparas** (tu equipo). Se copia solo lo que está dentro del marco, con un margen de 2,5 %, a la resolución de la cámara (lado mayor de hasta 2400 px). Antes de disparar puedes activar **Solo en este dispositivo**. No sale nada.
3. **Se guarda** (almacenamiento de tu equipo). La foto se convierte en un JPEG con lado mayor de hasta 1600 px, más una miniatura de 480 px, y se guarda en IndexedDB con estado "en la cola". La pantalla del apunte se abre enseguida: la captura nunca espera a la IA. No sale nada.
4. **La cola elige la ruta** (tu equipo). La cola trabaja un apunte a la vez, el más antiguo primero, y el router decide dónde corre cada tarea (sección 4). Si no hay ninguna ruta (sin internet y sin modelo local, sin tu permiso o sin cupo), el apunte espera y sigue solo cuando vuelve la conexión, cuando un modelo queda listo o cuando reabres la app. Si todavía no diste permiso para la nube, aquí aparece la hoja que lo pide.
5. **Gemini lee la foto** (nube, `model_vision`). Sale la foto en JPEG (en base64), las instrucciones de lectura y tu comentario (hasta 200 caracteres). Vuelve el texto, con las fórmulas en LaTeX, y qué tan legible era. **Tiempo típico: 2 a 6 s** (límite: 30 s). El texto se guarda apenas llega.
6. **Gemini organiza el apunte** (nube, `model_text`). Sale el texto leído (hasta 2400 caracteres) y tu comentario; la foto ya no. Vuelve el tipo (ejercicio, pizarra, fórmula, duda u otro), el título, la materia, el tema, qué enseña y qué hay que saber antes. Sin tiempo medido todavía (límite: 15 s). Las etiquetas que tú pusiste nunca se sobrescriben.
7. **Gemini lo resuelve de frente** (nube, `model_reasoning`: gemini-3.5-flash-lite, con razonamiento alto). Si es un ejercicio, alRato pide la solución completa en cuanto termina de organizarlo y tienes el apunte abierto (la cámara te deja ahí), sin que toques nada: es el modo **Resolverlo de frente**, el predeterminado (`auto_solve` en Remote Config). Si la lectura quedó dudosa, espera a que revises el texto y toques **Resolver**. El otro modo, **Primero pistas**, se elige en **Tu IA › Cuando fotografías un ejercicio**. Antes, tu equipo arma el pedido: tu historial (hasta 5 nombres de conceptos) y hasta 3 apuntes tuyos relacionados, elegidos en el equipo (260 caracteres de cada uno). Sale eso, el ejercicio y tu comentario; la foto no. El modelo razona con nivel "high" y tiene hasta 12 288 tokens entre razonamiento y respuesta; si pasa de 40 s, entra el siguiente de la lista. **Tiempo típico: 10,4 s de mediana** con la app tal como se publicó ([`EVALUATION.md`](EVALUATION.md)): con 51 ejercicios de respuesta conocida acertó los 50 que se pudieron calificar (el 51.º también era correcto, pero un error de formato, ya corregido, lo ocultó al calificador), el verificador confirmó 30 por su cuenta y no hubo ningún falso «comprobado».
8. **Tu equipo comprueba la respuesta** (CPU, sin IA y sin red). El verificador lee el ejercicio de tu apunte y la última línea de la solución, y hace la cuenta: pone las soluciones en la ecuación (y avisa si falta alguna), compara una derivada, o la de una primitiva, con la pendiente numérica en 8 puntos, integra con la regla de Simpson (1000 tramos) o evalúa los dos lados de un cálculo. Si cuadra, aparece **Comprobado en este dispositivo, sin IA**. Si no sabe comprobar ese tipo de ejercicio, no la da por buena ni por mala. No sale nada.
9. **Corrige una vez, solo si hubo error** (nube, `model_repair`). Si el verificador demostró que la respuesta está mal, la corrección escala a un modelo más fuerte, gemini-3.5-flash: recibe qué falló y el intento anterior (hasta 1500 caracteres) y escribe una solución corregida, que se vuelve a comprobar. Pasa como máximo una vez por solución y cuesta otra espera, algo más larga (en la evaluación, gemini-3.5-flash tardó 15,7 s de mediana).
10. **Tu equipo la dibuja como un video** (sin modelo). Cada paso se escribe símbolo por símbolo, mientras se dibuja a la vez una escena animada (encima de los pasos en el celular y a su lado en una pantalla ancha): la gráfica con sus ceros, dos curvas que se cortan, el área llenada con rectángulos, secantes que se vuelven tangente, el círculo unitario o una curva paramétrica. La respuesta final queda en un recuadro y, si el verificador pudo revisarla, a su lado aparece el resultado de la comprobación. Un solo reloj mueve la escritura y el dibujo, así que el video se puede pausar y adelantar. El modelo solo nombra la escena y sus fórmulas; cada coordenada la calcula tu equipo. No sale nada.
11. **Llega la retroalimentación** (ya venía con la solución; no hay otra llamada). Debajo de la solución aparecen el **Método**, la **Idea clave**, el **Error común** y, si tu historial lo dice, qué te cuesta. No sale nada.
12. **Se programa la práctica** (tu equipo). La solución trae una pregunta corta; si el verificador demuestra que su respuesta es falsa, se descarta. Con **Practicar** se crea una tarjeta, y según cómo te fue (**Lo recordé** o **Necesité ayuda**) vuelve en 1, 3, 7, 16 o 35 días. No sale nada.
13. **Queda el recibo** (tu equipo). Cada llamada a un modelo deja un recibo, y **Cómo lo resolvió alRato** lista cada paso y dónde corrió.

La mayor parte de la espera está en los pasos 5 y 7.

**Diferencias con el caso común:**

- **Computadora con Gemini Nano listo:** las pistas (modo **Primero pistas**) y las ayudas cortas corren en el equipo; con datos móviles pagados, la foto también se lee ahí. Sin internet, Gemini Nano hace las tareas en el equipo, incluida la solución, y el verificador la comprueba igual.
- **Apunte privado:** solo Gemini Nano puede trabajarlo. Sin Gemini Nano (todo celular hoy) espera con el aviso "Apunte privado. Se queda aquí hasta que este dispositivo tenga un modelo local."
- **Sin internet y sin modelo local:** la foto se guarda ("Guardado. alRato lo leerá cuando vuelva la conexión.") y el resto sigue solo al volver la red.

## 4. El modelo híbrido

### 4.1 Los cuatro modos de Firebase AI Logic

El SDK de Firebase AI Logic (versión 13.4) tiene cuatro modos de inferencia. alRato no fija uno para toda la app: elige uno por tarea en `decideRoute()` ([`src/ai/router.ts`](../src/ai/router.ts)), y [`src/ai/engine.ts`](../src/ai/engine.ts) lo ejecuta con una sola llamada que configura las dos rutas (`inCloudParams` y `onDeviceParams`) con el mismo esquema JSON.

| Modo | Qué hace | Cuándo lo usa alRato |
|---|---|---|
| `ONLY_ON_DEVICE` | Solo el modelo del equipo (Gemini Nano) | Apuntes privados, o cuando la nube no se puede usar y Gemini Nano está listo |
| `PREFER_ON_DEVICE` | El equipo si su modelo está listo; si no, la nube | Pistas y ayudas cortas; leer una foto con datos móviles; la preferencia **Primero el dispositivo**; y siempre que no hay modelo local, para aprovechar Gemini Nano si termina de descargarse justo antes de la llamada |
| `PREFER_IN_CLOUD` | La nube si se puede; si no, el equipo | Leer fotos, organizar, la solución completa, textos de más de 3500 caracteres y la preferencia **Mejor calidad** |
| `ONLY_IN_CLOUD` | Solo la nube | El router nunca lo elige. El motor lo usa para reintentar en la nube cuando el modelo del equipo falló o dio una respuesta inservible y, con Gemini Nano listo, para probar uno por uno los modelos de la solución completa antes de recurrir a él. Nunca para un apunte privado |

### 4.2 Cómo elige el router

`decideRoute()` es una función pura (sin red y sin modelo) que se evalúa antes de cada llamada. Gana la primera regla que se cumple:

1. **Apunte privado:** `ONLY_ON_DEVICE` si Gemini Nano está listo; si no, espera.
2. **La nube no se puede usar** (sin internet, sin Firebase configurado, sin tu permiso, con el tope diario alcanzado, sin cupo en ningún modelo de la lista o con App Check en pausa): `ONLY_ON_DEVICE` si Gemini Nano está listo; si no, espera con un aviso que dice por qué.
3. **No hay modelo local** (todo celular hoy): `PREFER_ON_DEVICE`, que en la práctica es la nube.
4. **Tu preferencia** en **Tu IA › ¿Dónde debe correr la IA?**: **Primero el dispositivo** da `PREFER_ON_DEVICE`; **Mejor calidad** da `PREFER_IN_CLOUD`.
5. **Leer una foto:** con datos móviles pagados, `PREFER_ON_DEVICE` (ahorra tus datos); si no, `PREFER_IN_CLOUD` (la letra a mano y las fórmulas piden el mejor modelo de visión).
6. **Organizar:** `PREFER_IN_CLOUD`, porque el tipo y las conexiones deciden lo que ves después.
7. **Solución completa:** `PREFER_IN_CLOUD`, porque es un razonamiento largo que se pide una vez por ejercicio.
8. **Texto de más de 3500 caracteres:** `PREFER_IN_CLOUD`.
9. **Todo lo demás (pistas y ayudas cortas):** `PREFER_ON_DEVICE`: rápido, gratis y privado.

Después de decidir, el motor cubre lo que el SDK no cubre: si el modelo del equipo falla o devuelve algo inservible y el apunte no es privado, reintenta en la nube (`device_failed_fallback`); si la nube falla por un problema pasajero y Gemini Nano está listo, termina en el equipo (en la solución completa, solo después de probar todos los modelos de la lista). Los datos móviles se detectan con la Network Information API del navegador (ahorro de datos, red celular, o 3G o menos).

### 4.3 Qué corre en el equipo y qué en la nube

- **En el equipo, sin ningún modelo:** la cámara y el recorte, el guardado, la cola y sus reintentos, el router, la búsqueda de apuntes relacionados (compara lo que un apunte *necesita* con lo que otro *enseña*), la validación de cada respuesta contra su esquema, el verificador, el dibujo, la memoria del estudiante, los repasos y los recibos. Todo es JavaScript que corre en la CPU, también en el celular.
- **En el equipo, con modelo:** Gemini Nano, a través de la Prompt API de Chrome, cuando Chrome lo tiene listo. Solo existe en Chrome de computadora: Chrome 148 o más; Windows 10 u 11, macOS 13 o más, Linux o ChromeOS (Chromebook Plus); 22 GB libres; y una GPU con más de 4 GB de VRAM, o 16 GB de RAM con 4 núcleos de CPU. Se descarga una sola vez con el botón **Descargar IA local** (Chrome exige que lo toque el usuario).
- **En la nube:** los modelos Gemini, en los centros de datos de Google, a través de Firebase AI Logic con la Gemini Developer API (plan gratuito). Leen la foto, organizan, escriben la solución y la corrección, y dan las pistas cuando no hay Gemini Nano.

### 4.4 Recibos: la prueba de cada respuesta

Cada respuesta de un modelo guarda un recibo ([`src/core/types.ts`](../src/core/types.ts)): la ruta real (`on_device` o `in_cloud`, tomada de `response.inferenceSource` del SDK, no supuesta), el modo pedido, el motivo en palabras simples, el modelo, el tiempo, los bytes enviados (cero en el equipo) y si salió la foto. En pantalla se lee **En el dispositivo · nada enviado** o **En la nube · … enviados · con foto**, con **¿Por qué esta ruta?**. Si el SDK tomó la otra ruta, el motivo se ajusta para contar lo que de verdad pasó. Además, debajo de cada ayuda o solución, el propio navegador dice cuántos pedidos salieron hacia los modelos de Firebase AI Logic mientras se hacía (**Medido por tu navegador**, [`src/ai/network.ts`](../src/ai/network.ts)): ninguno si se hizo en el equipo, uno en el caso normal en la nube, y más si entró un modelo de respaldo o hubo corrección. Es una ventana de tiempo: si otra tarea de IA empezó mientras tanto, no se muestra, para no contar pedidos ajenos. **Tu IA** suma las respuestas hechas en el equipo y en la nube.

### 4.5 Apuntes privados

Un apunte marcado **Solo en este dispositivo** (al tomar la foto) o **Guardar solo en este dispositivo** (después) está protegido en seis puntos:

1. El router solo le da `ONLY_ON_DEVICE`, o lo hace esperar.
2. `assertOnDevicePossible()` rechaza la llamada antes del SDK si el navegador no tiene la Prompt API. En el SDK 13.4, ese caso se iba a la nube sin avisar; [`tests/engine.test.ts`](../tests/engine.test.ts) lo vigila contra el SDK real.
3. Una respuesta privada que no venga del equipo se descarta.
4. Un fallo con un apunte privado nunca se reintenta en la nube.
5. Los apuntes privados no entran en ningún pedido que pueda ir a la nube: ni como apunte relacionado, ni en el historial, ni con sus pistas.
6. Si lo marcas privado mientras un modelo trabaja, esa respuesta se descarta y no sale nada más.

La privacidad empieza en la captura: marcarlo después no recupera lo que ya salió.

### 4.6 Tope diario y cupos

- **Tope por navegador:** 40 respuestas de la nube por día (desde la medianoche local), contadas en la tabla `usage`. Al llegar, la tarea pasa a Gemini Nano o espera. Protege el cupo de accidentes; no es una barrera de seguridad.
- **Cupo por modelo:** si Google responde que un modelo agotó su cupo diario, este navegador deja de pedírselo hasta la medianoche del Pacífico y usa el siguiente de la lista. Si todos están agotados, la tarea pasa a Gemini Nano o espera ("Continuará mañana").
- **Pausa de App Check:** si App Check rechaza este navegador, la nube se pausa ahí unas 24 horas, como hace el SDK. **Reintentar** la levanta a propósito.

### 4.7 Modelos de respaldo con Remote Config

Los modelos y los límites no quedan fijos: el código trae valores por defecto, y Remote Config ([`src/firebase/remoteConfig.ts`](../src/firebase/remoteConfig.ts), [`remoteconfig.template.json`](../remoteconfig.template.json)) los cambia desde la consola de Firebase sin publicar otra versión. Cada lista va separada por comas: el primero es el preferido y los demás son respaldos.

| Parámetro | Valor por defecto | Para qué |
|---|---|---|
| `model_vision` | gemini-3.5-flash-lite, gemini-3.5-flash, gemini-4-hydrogen | Leer fotos |
| `model_text` | gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-3.5-flash | Organizar, pistas y ayudas cortas |
| `model_reasoning` | gemini-3.5-flash-lite, gemini-3.5-flash, gemini-3.1-flash-lite | La solución completa |
| `model_repair` | gemini-3.5-flash, gemini-4-hydrogen, gemini-3.5-flash-lite | La única corrección, cuando el verificador demostró un error: el modelo más fuerte primero |
| `solution_thinking`, `solution_max_tokens`, `solution_timeout_ms` | high, 12 288, 40 000 ms | Cuánto razonan el resolutor y la corrección, y cuánto se espera a cada modelo |
| `long_input_chars`, `daily_cloud_cap` | 3500, 40 | Umbral de texto largo y tope diario |
| `auto_solve` | true | Resolver un ejercicio apenas se lee |

El resolutor se eligió midiendo ([`EVALUATION.md`](EVALUATION.md)): gemini-3.5-flash-lite acertó casi todo, fue el más rápido de los modelos probados y tiene un cupo gratuito grande. Los modelos más fuertes tienen poco cupo gratuito, así que van primero solo en la corrección, donde el verificador ya encontró un error de verdad.

El motor salta los modelos sin cupo y pasa al siguiente si uno falla por un problema pasajero. En la solución completa también pasa al siguiente si un modelo fue retirado (error 400 o 404) o si su respuesta llegó cortada o mal formada, y si un modelo no acepta un nivel de razonamiento, se lo vuelve a pedir sin él.

### 4.8 Nadie entrena a Gemini: lo que alRato aprende es tu perfil

alRato no entrena ni ajusta ningún modelo: Gemini y Gemini Nano llegan ya entrenados por Google, y no hay *fine-tuning*. Lo que alRato "aprende" es sobre ti, como un tutor que recuerda ([`src/core/learner.ts`](../src/core/learner.ts)). Por cada concepto que enseñan tus apuntes, mira hasta qué peldaño de ayuda llegaste y cómo te fue al practicar, y calcula un dominio de 0 a 1 (mitad ayuda, mitad práctica): por debajo de 0,45 es "te cuesta" y desde 0,75 es "lo dominas". Una solución que alRato te mostró de frente no cuenta como dificultad: solo cuentan las pistas que fuiste pidiendo. Ese perfil se guarda solo en tu equipo y se ve en **Tu IA › Lo que alRato aprendió de ti**. Al modelo le llegan como mucho 3 conceptos que te cuestan y 2 que dominas, solo como nombres; y un apunte que puede ir a la nube solo usa lo aprendido de tus apuntes no privados.

### 4.9 El modelo experimental para celulares está apagado

En el código hay un modelo local experimental para celulares: WebLLM sobre WebGPU, con Gemma 3 1B (602 MB) o Qwen2.5 0.5B (290 MB), que correría en la GPU del teléfono ([`src/ai/localModel.ts`](../src/ai/localModel.ts)). **En la versión del concurso está apagado**, porque las reglas piden que toda la inferencia de IA de la app pase por Firebase AI Logic, y WebLLM no es parte de Firebase AI Logic. Solo se enciende al construir con `VITE_LOCAL_MODEL=on` ([`src/env.d.ts`](../src/env.d.ts), [`vite.config.ts`](../vite.config.ts)). Sin eso, el módulo se declara no disponible (`unsupported`), nunca toca WebGPU, su tarjeta no aparece en **Tu IA** y su código no entra al paquete. Por eso, en la versión del concurso, la única IA en el equipo es Gemini Nano.

## 5. El APK (Android)

### 5.1 Qué es una Trusted Web Activity

Una Trusted Web Activity (TWA) es una app de Android que abre un sitio web a pantalla completa dentro de Chrome, sin barra de direcciones, cuando el sitio y la app demuestran que son del mismo dueño. El APK de alRato es solo el lanzador: al tocar su ícono, Chrome abre `https://alrato-e3564.web.app/` y ahí corre la misma app, con el mismo código y las mismas reglas de privacidad que en la web. Se generó con Bubblewrap a partir de [`android/twa-manifest.json`](../android/twa-manifest.json).

### 5.2 Ficha

| | |
|---|---|
| Paquete | `app.alrato` |
| Versión | 1.0.2 (versionCode 3) |
| Android | 7.0 o más (API 24); compilado para la API 36 |
| Abre | `https://alrato-e3564.web.app/`, a pantalla completa |
| Código Android | el lanzador de android-browser-helper 2.8.0 |
| Tamaño | unos 1,1 MB (`alRato-1.0.2.apk`) |
| Sin soporte de TWA | abre el sitio en una pestaña personalizada (`fallbackType: customtabs`) |
| Notificaciones | apagadas |

### 5.3 Qué trae y qué no

- **Trae:** el lanzador, el ícono, la pantalla de inicio blanca, los colores, el nombre, la dirección del sitio, la declaración que lo une al sitio (`asset_statements`) y un atajo a la configuración del sitio (al mantener presionado el ícono).
- **No trae:** el código de alRato (ni HTML ni JavaScript), ningún modelo de IA, ninguna clave de API y ningún dato tuyo. Tampoco declara permisos de Android para cámara, almacenamiento o internet: de todo eso se encarga Chrome.

### 5.4 Firma y Digital Asset Links

El APK está firmado con la llave de publicación de los autores, que se guarda fuera del repositorio y nunca se sube (ver [`.gitignore`](../.gitignore)). Todas las versiones usan la misma llave, así que una versión nueva se instala encima de la anterior. La huella SHA-256 del certificado es pública: está en [`public/.well-known/assetlinks.json`](../public/.well-known/assetlinks.json).

Ese archivo es la mitad web de **Digital Asset Links**: dice que la app `app.alrato` firmada con esa huella puede manejar todo el sitio (`delegate_permission/common.handle_all_urls`). Firebase Hosting lo sirve como JSON y sin caché. La otra mitad está en el APK, que declara el sitio y un filtro de enlaces `https` con verificación automática. Cuando las dos mitades coinciden, Chrome muestra la web sin barra de direcciones. Para Google Play habría que subir el `.aab` y agregar a ese archivo la huella de Play App Signing.

### 5.5 Cómo se actualiza

Publicar la web (`firebase deploy --only hosting`) actualiza la app en todos los APK instalados, sin APK nuevo: el service worker baja la versión nueva (`registerType: 'autoUpdate'`), y Firebase Hosting sirve `index.html` y `sw.js` sin caché, para que siempre se compruebe si hay cambios. Solo hace falta otro APK para cambiar la "cáscara": nombre, ícono, colores o número de versión.

### 5.6 Cámara, galería y datos

- **Cámara:** la pide Chrome, como en cualquier sitio. alRato llama a `getUserMedia` y Chrome muestra su aviso; si Chrome aún no tiene permiso de cámara en Android, el sistema también se lo pide. Si la bloqueaste, mantén presionado el ícono de alRato, abre la configuración del sitio y permite la cámara. El sitio solo se permite la cámara a sí mismo (`Permissions-Policy: camera=(self)`).
- **Galería:** usa el selector de imágenes del sistema, así que no hace falta permiso de almacenamiento.
- **Tus datos:** los guarda Chrome para el sitio (IndexedDB) en la memoria del celular; el APK no guarda tus apuntes. Para borrarlos: **Tu IA › Borrar todo de este dispositivo**.

### 5.7 Sin conexión

El APK no trae la app adentro, así que la primera vez necesita internet para descargarla. Después, el service worker la abre sin red: la biblioteca, las soluciones ya guardadas con sus animaciones, la búsqueda y la práctica funcionan. Una foto nueva se guarda y espera ("Guardado. alRato lo leerá cuando vuelva la conexión.") y sigue sola cuando vuelve la red. Sin red, en el celular no hay IA, porque la versión del concurso no tiene un modelo local para celulares.

### 5.8 Instalarlo (para el jurado)

1. Usa un celular con Android 7.0 o más y Chrome actualizado.
2. Copia `alRato-1.0.2.apk` al celular (por cable, correo o una carpeta en la nube) y ábrelo.
3. Android pide una vez permitir instalaciones desde esa app. Acéptalo e instala.
4. Abre alRato con internet. La primera foto pide la cámara, y la primera tarea en la nube muestra la hoja de permiso: **Tengo 18+ y acepto** o **Dejar todo en este dispositivo**.
5. Abre el recibo de cualquier respuesta: dirá **En la nube**, y en **¿Por qué esta ruta?**: "Este dispositivo no tiene modelo local, así que Firebase AI Logic usó la nube."

Sin instalar nada, abrir `https://alrato-e3564.web.app` en Chrome da la misma app.

### 5.9 Límites del APK

- **Chrome para Android no ofrece Gemini Nano (la Prompt API) a las páginas web**, así que en el APK toda la IA corre en la nube a través de Firebase AI Logic. **Tu IA** lo dice: "Necesita Chrome en una computadora. En este dispositivo alRato usa la nube." Un apunte privado se guarda, pero espera en ese celular, porque los privados tampoco se sincronizan.
- **No se ha probado todavía en un celular real ni en un emulador.**
- **No está en Google Play:** se instala a mano.
- **Trabajo futuro:** una app nativa de Android con la inferencia en el dispositivo de Firebase AI Logic. El [ADR-001](es/ADR-001-inferencia-hibrida.md) explica por qué hoy no se eligió una app nativa con modelo local (alternativa C).

## 6. Seguridad y privacidad

- **App Check.** Cada llamada a la nube lleva un token de App Check que el navegador obtiene con reCAPTCHA Enterprise (una clave por puntaje, sin casilla de "no soy un robot"), y Firebase AI Logic exige ese token. Sin App Check, la ruta en la nube queda cerrada. Los tokens de depuración solo existen en desarrollo y nunca se suben al repositorio.
- **Sin clave de Gemini en la app.** No hay clave de la API de Gemini ni en la app ni en el repositorio: Firebase AI Logic no la necesita en el cliente. La configuración web de Firebase, que identifica al proyecto y va en la app publicada, viene de un archivo `.env` local que no está en el repositorio.
- **Permiso antes de enviar.** La primera vez que un apunte necesita la nube, una hoja explica en palabras simples que alRato usa el plan gratuito de la API de Gemini: Google puede usar lo enviado para mejorar sus productos y hay personas que pueden leerlo; hay que tener 18 años o más; no se ofrece en el Espacio Económico Europeo, Reino Unido ni Suiza; y conviene no fotografiar información personal ni a otras personas. Si dices que no, todo se queda en el equipo: corre en Gemini Nano si existe, o espera. La decisión se guarda solo en tu equipo y se cambia en **Tu IA › IA en la nube**. El permiso se vuelve a mirar antes de cada pedido: si apagas la IA en la nube a mitad de una solución, no sale ningún pedido más.
- **Solo lo necesario.** Leer envía la foto; organizar, el texto; ayudar y resolver, el apunte y, como mucho, fragmentos de 3 apuntes no privados. Las ayudas y la solución nunca envían la foto.
- **El contenido es dato, no orden.** Lo que viene de tus apuntes y el intento que se corrige van entre etiquetas (`<note>`, `<comment>`, `<prior>`, `<earlier>`), y las instrucciones le dicen al modelo que no obedezca nada de lo que hay dentro. Cada respuesta se valida contra su esquema, KaTeX corre con `trust: false`, y las funciones que se dibujan se leen con un analizador propio: nunca se ejecutan como código.

**Qué se guarda y dónde:**

| Dónde | Qué |
|---|---|
| IndexedDB del navegador, en tu equipo | `captures`: foto, miniatura, texto, etiquetas, estado, privacidad y últimos recibos · `aids`: soluciones, pistas, retroalimentación, comprobación y recibos · `cards`: tarjetas de práctica y sus fechas · `usage`: una fila por respuesta de un modelo (ruta, tiempo, bytes) · `kv`: datos de la sincronización (si está activada, qué falta borrar en la nube y hasta dónde se sincronizó) |
| localStorage, en tu equipo | Tu permiso para la nube, idioma, tema, modo de ayuda, preferencia de ruta, pausa de App Check y modelos sin cupo hoy |
| Caché del service worker, en tu equipo | Los archivos de la app |
| Chrome, fuera de alRato | Gemini Nano, si lo descargaste |
| Firestore, solo si activas la sincronización | De cada apunte no privado: foto (hasta 700 KB), miniatura (hasta 64 KB), texto, comentario, etiquetas y conceptos, en un espacio que solo tu cuenta puede leer |

**Nunca sale de tu equipo:** un apunte privado ni su foto; tu perfil de aprendizaje completo (solo viajan hasta 5 nombres de conceptos dentro de un pedido permitido); tus tarjetas, tus respuestas de práctica y cómo te calificaste; los recibos y los contadores; y la búsqueda en tu biblioteca. Con la sincronización activada, las pistas, la práctica y los recibos también se quedan en el equipo, y las reglas de Firestore rechazan cualquier documento marcado privado. **Borrar todo de este dispositivo** elimina apuntes, fotos, ayudas, tarjetas y contadores.

## 7. Límites honestos

- **Nada se ha probado todavía en un celular real,** ni el APK ni la web. Las pruebas de extremo a extremo corren en el Chrome de una computadora, en tamaño de celular y de escritorio, con las respuestas de red simuladas: prueban rutas, recibos, privacidad, permisos y fallos, no la calidad de los modelos.
- **Gemini Nano no estaba disponible en la computadora donde se grabó el video,** así que todas las respuestas del video vienen de la nube. Las computadoras y celulares de los autores no pueden ejecutarlo. Gemini Nano corrió de verdad una sola vez, en una máquina virtual en la nube, solo con CPU (4 núcleos y 16 GB de RAM): tardó 152 s en descargarse, respondió en 3,2 a 6,9 s y clasificó el ejercicio de ejemplo como fórmula en 3 de 4 intentos. Son muestras sueltas, no una medición de rendimiento.
- **La calidad solo está medida para el resolutor** ([`EVALUATION.md`](EVALUATION.md)): con la configuración publicada (gemini-3.5-flash-lite con razonamiento alto), la app dio la respuesta correcta en los 50 ejercicios que se pudieron calificar, con una mediana de 10,4 s y un máximo de 21 s; el verificador confirmó 30 sin IA, sin ningún falso «comprobado» ni falsa alarma. La prueba tiene 51 ejercicios de respuesta conocida (álgebra, sistemas, derivadas, integrales, trigonometría y aritmética, y problemas con texto) y se hizo con [`scripts/eval-solver.mjs`](../scripts/eval-solver.mjs), una corrida por modelo en un solo día. En ninguna corrida el verificador dio por comprobada una respuesta equivocada. No hay cifras todavía para leer letra a mano, para la calidad de las conexiones entre apuntes ni para el tiempo de organizar y de las pistas.
- **El cupo gratuito es compartido.** alRato usa solo el plan gratuito de la API de Gemini, sin facturación. El cupo se cuenta por proyecto, así que todos los visitantes de la app publicada lo comparten. El 24 de noviembre de 2026, Google AI Studio mostraba 500 pedidos diarios para gemini-3.5-flash-lite y para gemini-3.1-flash-lite; en la evaluación, el cupo gratuito de gemini-3.5-flash se acabó tras unos 22 pedidos y el de gemini-4-hydrogen tras unos 12. El tope de 40 por navegador se aplica en el equipo: protege el cupo de accidentes, pero no es seguridad, y un reintento tras una mala respuesta de Gemini Nano puede pasarlo.
- **El verificador es estrecho a propósito:** ecuaciones en *x*, sistemas de dos funciones, derivadas (también en un punto), integrales definidas e indefinidas y cálculos sin incógnita. Para lo demás calla, y pide como máximo una corrección por solución.
- **La privacidad empieza en la captura.** Marcar un apunte como privado después no recupera lo que ya salió, ni un pedido que ya estaba en camino.
- **Los recibos cuentan la carga útil, no todo el tráfico:** dejan fuera los encabezados HTTP y el sobre JSON.
- **App Check todavía no usa tokens de un solo uso** (protección contra repetición), y un rechazo deja sin nube a ese navegador unas 24 horas.
- **Los datos móviles se detectan de forma aproximada,** con una API que no todos los navegadores tienen.
- **La sincronización es simple:** gana la versión más reciente, y un apunte que no cabe en un documento de Firestore se queda en el equipo.
- **La práctica es autoevaluada,** y los intervalos (1, 3, 7, 16 y 35 días) son valores de partida, no ajustados con datos.
- **No hay evaluación con estudiantes,** así que no afirmamos mejoras de aprendizaje.

## 8. Glosario

- **CPU:** el procesador principal del celular o la computadora. Ejecuta el JavaScript de alRato: la cola, el router, el verificador, el dibujo y los repasos.
- **GPU:** el procesador gráfico. En alRato la usa Gemini Nano, en computadoras con una GPU de más de 4 GB de memoria. En la versión del concurso, ningún modelo de IA usa la GPU del celular.
- **PWA (aplicación web progresiva):** una página web que se instala como app, abre en su propia ventana y funciona sin conexión después de la primera visita.
- **Service worker:** un pequeño programa del navegador que guarda una copia de los archivos de la app y la abre sin red.
- **IndexedDB:** la base de datos que el navegador tiene en tu equipo. Ahí guarda alRato tus fotos, apuntes, soluciones y tarjetas.
- **TWA (Trusted Web Activity):** una app de Android que muestra un sitio web a pantalla completa dentro de Chrome. Así funciona el APK de alRato.
- **Gemini Nano:** el modelo de IA pequeño de Google que Chrome de computadora descarga una vez y ejecuta en el propio equipo.
- **Prompt API:** la interfaz de Chrome (`LanguageModel`) que deja a una página web usar Gemini Nano.
- **Firebase AI Logic:** el servicio de Google por el que pasan todas las llamadas de alRato a Gemini. Su SDK elige entre el modelo del equipo y el de la nube según el modo de inferencia.
- **App Check:** el servicio de Firebase que comprueba que una llamada viene de la app real y no de un script. alRato lo usa con reCAPTCHA Enterprise.
- **Remote Config:** ajustes de Firebase que se cambian desde la consola sin publicar otra versión, como los nombres de los modelos o el tope diario.
- **Verificador:** el código de alRato que comprueba la respuesta final con aritmética, en el equipo y sin IA ([`src/core/verifier.ts`](../src/core/verifier.ts)).

## Fuentes

- Visión general, decisiones y límites: [`README.md`](../README.md), [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`docs/es/ADR-001-inferencia-hibrida.md`](es/ADR-001-inferencia-hibrida.md), [`docs/demo/VIDEO_SCRIPT.md`](demo/VIDEO_SCRIPT.md)
- IA, rutas y modelos: [`src/ai/router.ts`](../src/ai/router.ts), [`src/ai/engine.ts`](../src/ai/engine.ts), [`src/ai/device.ts`](../src/ai/device.ts), [`src/ai/errors.ts`](../src/ai/errors.ts), [`src/ai/quota.ts`](../src/ai/quota.ts), [`src/ai/appcheck.ts`](../src/ai/appcheck.ts), [`src/ai/network.ts`](../src/ai/network.ts), [`src/ai/help.ts`](../src/ai/help.ts), [`src/ai/prompts.ts`](../src/ai/prompts.ts), [`src/ai/validate.ts`](../src/ai/validate.ts), [`src/ai/localModel.ts`](../src/ai/localModel.ts), [`src/env.d.ts`](../src/env.d.ts)
- Lo que corre en el equipo: [`src/core/captures.ts`](../src/core/captures.ts), [`src/core/image.ts`](../src/core/image.ts), [`src/core/db.ts`](../src/core/db.ts), [`src/core/queue.ts`](../src/core/queue.ts), [`src/core/retrieval.ts`](../src/core/retrieval.ts), [`src/core/verifier.ts`](../src/core/verifier.ts), [`src/core/learner.ts`](../src/core/learner.ts), [`src/core/srs.ts`](../src/core/srs.ts), [`src/core/consent.ts`](../src/core/consent.ts), [`src/core/settings.ts`](../src/core/settings.ts), [`src/core/types.ts`](../src/core/types.ts)
- Pantallas: [`src/ui/CaptureScreen.tsx`](../src/ui/CaptureScreen.tsx), [`src/ui/DetailScreen.tsx`](../src/ui/DetailScreen.tsx), [`src/ui/SolutionSteps.tsx`](../src/ui/SolutionSteps.tsx), [`src/ui/Board.tsx`](../src/ui/Board.tsx), [`src/ui/Visuals.tsx`](../src/ui/Visuals.tsx), [`src/ui/CloudConsent.tsx`](../src/ui/CloudConsent.tsx), [`src/ui/YourAiScreen.tsx`](../src/ui/YourAiScreen.tsx), [`src/i18n/es.ts`](../src/i18n/es.ts)
- Firebase: [`src/firebase/app.ts`](../src/firebase/app.ts), [`src/firebase/remoteConfig.ts`](../src/firebase/remoteConfig.ts), [`src/firebase/sync.ts`](../src/firebase/sync.ts), [`firebase.json`](../firebase.json), [`firestore.rules`](../firestore.rules), [`remoteconfig.template.json`](../remoteconfig.template.json)
- Web instalable y arranque: [`vite.config.ts`](../vite.config.ts), [`src/main.tsx`](../src/main.tsx)
- Android: [`android/twa-manifest.json`](../android/twa-manifest.json), [`android/app/build.gradle`](../android/app/build.gradle), [`android/app/src/main/AndroidManifest.xml`](../android/app/src/main/AndroidManifest.xml), [`public/.well-known/assetlinks.json`](../public/.well-known/assetlinks.json), [`.gitignore`](../.gitignore)
- Pruebas y evaluación: [`docs/EVALUATION.md`](EVALUATION.md) (precisión y tiempos del resolutor y de los modelos de la corrección), [`tests/engine.test.ts`](../tests/engine.test.ts), [`tests/router.test.ts`](../tests/router.test.ts), [`scripts/e2e.mjs`](../scripts/e2e.mjs), [`scripts/eval-solver.mjs`](../scripts/eval-solver.mjs), [`tests/eval/exercises.json`](../tests/eval/exercises.json)
- Tiempo típico de leer una foto (2 a 6 s): mediciones de los autores con los modelos reales, que no están en el repositorio.
