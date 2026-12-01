# Cambios del 1–2 dic 2026 (para revisar)

Todo está en `main` de `mateozshop-back` y `mateozshop-front`, publicado en Vercel.
Migraciones nuevas: **0061** y **0062** (más la lista inicial **0062b**). Las tres están aplicadas en producción.

## 1. «¿Cuánto paga?»: desempate por sorteo (back be7175a, front 4da84d9)
- `migrations/0061_desempate_sorteo.sql`: si varios votos quedan a la misma distancia (o con el mismo número), el ganador se sortea en SQL (`ORDER BY gen_random_uuid()`) y se guardan los empatados en `stream_predictions.tied_vote_ids`. El overlay y la vista previa devuelven `tied`.
- `public/overlay/bono.html`: ruleta horizontal con los empatados (avatar, nombre, origen), tic con `&vol`, brillo y flash en el ganador. Para probar: `?test=empate`.
- Mientras gira la ruleta, Discord, el chat, la web y la extensión no conocen el ganador (`hideTieWinner`, `TIE_REVEAL_SECONDS = 9`; `emitBonusEvent` espera antes de avisar).
- Chat: «Empate entre @a y @b: gana @c por sorteo».

## 2. Multicuentas (back ccd0832, front eb662bb)
- Votar en «¿cuánto paga?» y apostar en Classic exige un mínimo de minutos vistos en total (`user_watch_days`). Ajuste `minWatchMinutes` en «Predicciones del directo»: 15 por defecto (antes 60), 0 lo quita. Código `MIN_WATCH`, motivo `MINUTOS`. Está en `utils/accounts/watchTime.ts`.
- La IP (`user_ip_touch`) se apunta en segundo plano al entrar en la web (el front reenvía `x-client-ip`), en el login de la extensión y al votar o apostar desde la extensión.
- La ficha del usuario en el panel enseña los minutos vistos y las IPs que comparte con otras cuentas.

## 3. Cajas y «Dorados» (back 2193df0, 787bc41, c52bfa5; front cdc323b)
- `migrations/0062_dorados.sql`: tabla `golden_knives` (nombre, acabado, imagen, `weight` > 0, `strip_weight` 1–100, `units`), `loot_box_prizes.golden`, `loot_box_openings.golden_knife_id` y `needs_purchase`, y la función `open_loot_box_golden` (llama a `open_loot_box` y apunta el cuchillo en la misma transacción).
- `0062b_dorados_lista_inicial.sql`: 22 cuchillos con imagen del JSON público de ByMykel/CSGO-API. Los pesos son 80 % para los 9 medios, 19,9997 % para los 10 baratos y 0,0001 % para cada uno de los 3 top.
- Al tocar el premio marcado «Dorado», el back sortea el cuchillo por peso con la misma tirada verificable de la caja (cursor 2). Con `units = 0` se da igual y en Entregas sale «Comprar» junto al enlace de Steam del ganador.
- Panel → Cajas → pestaña **Dorados**: buscador de imágenes, peso, aparición en la tira, unidades e interruptor «enseñar probabilidades» (apagado). En cada premio hay una casilla «Dorado» (tiene que ser Legendario, de tipo objeto y sin stock).
- Web: fichas grandes, página `/puntos/cajas/[id]` con la tira nueva (franja y brillo de rareza, puntero dorado, 5,5 s, flash) y la segunda tirada de cuchillos del dorado (al azar en cada apertura y solo con cuchillos de la lista). Al ganar se pide el enlace de Steam. «Premios de esta caja» va sin probabilidades. La caja diaria usa la misma tira y se respeta `prefers-reduced-motion`.
- Bases legales: «El dorado da un cuchillo al azar de la lista de MateoZ; se entrega por intercambio de Steam».

## 4. Repaso de lanzamiento (front 12b2d4e)
- Los premios sin límite (stock 999) ya no enseñan «×999», dicen «Sin límite».
- Se probaron en producción un «¿cuánto paga?» y una Classic: web, eventos de Discord y cierre por tiempo funcionan. Se anularon después.

## Pendiente
- Mateo: marcar el premio Legendario como «Dorado», activar las cajas y poner las unidades de los cuchillos que tenga.
- En producción, subir a 15 la «Tira» de Mariposa, Karambit y M9 (`UPDATE golden_knives SET strip_weight = 15 WHERE weight <= 0.0001`). La 0062b ya lo trae así.
- Sin comprobar desde aquí: cómo se ven los avisos en Discord, el bot en Vultam y el bot del chat de Kick.
