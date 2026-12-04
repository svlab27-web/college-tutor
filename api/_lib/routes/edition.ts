// GET /api/edition — режим установки и название школы (#108, ①б). Без входа: экран должен знать режим ещё до
// Telegram — в режиме «эксперт» вне Telegram показываем «откройте в Telegram», а не демо колледжа.
// Только то, что и так видно на экране; ничего о пользователях и настройках.

import { editionInfo } from '../edition';
import { json } from '../http';

export async function getEdition(): Promise<Response> {
  return json(200, editionInfo());
}
