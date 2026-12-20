// Netlify Server: запускає той самий сервер гри. Netlify передає порт у змінній PORT.
import game from '../../server.js';

game.start(Number(process.env.PORT) || 3000);
