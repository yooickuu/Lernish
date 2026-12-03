# Lernish — журнал проекта

Обновлено 27 ноября 2026. Актуальная архитектура полностью заменяет прежний локальный торрент-плеер.

## Состояние

- Название, шапка, метаданные и оформление: **Lernish**.
- Статический HTML/CSS/ES Modules: интерфейс работает на GitHub Pages без локального компьютера и без npm-зависимостей.
- WebTorrent, YTS и локальные `/api/stream`, `/api/subtitles`, `/api/proxy` удалены из рабочего приложения. `server.js` — необязательный локальный сервер интерфейса и адаптер того же облачного Worker API.
- Подключён и проверен внешний источник VixSrc. Облачный Worker ещё не развёрнут: `PROXY_WORKER_URL` пуст, пока пользователь не развернёт свой Worker.

## Каталог и оформление

- 60 существующих фильмов; 48 сериалов, по 8 на каждый уровень A1–C2. Метаданные сериалов действительно загружены из TMDB: точный ID, английское название/описание, постер, IMDb ID при наличии, сезоны и количество эпизодов. Уровни — редакционная учебная классификация, не оценка TMDB.
- Сериалы включают Peppa Pig, Bluey, extr@ English, Friends, The Office, Stranger Things, Sherlock, Breaking Bad, Suits, The Crown, Black Mirror и другие.
- Список реальных эпизодов выбранного сезона загружается из `/tv/{id}/season/{number}` при открытии, затем кэшируется. Будущие эпизоды с известной датой выхода не предлагаются к просмотру.
- Обновление метаданных при необходимости: `npm run sync:series` (не нужно для запуска).
- Шапка переключает «Фильмы» / «Сериалы», в каждой вкладке шесть уровней. Переключатель поддерживает клавиатуру.
- Тёмная тема: графит и бронзово-янтарные радиальные градиенты, стеклянные карточки. Светлая: жемчужно-кремовый градиент, белые карточки, мягкие тени.
- Плавные cubic-bezier переходы карточек, вкладок, островка и плеера. `prefers-reduced-motion` отключает анимации.
- `formatDuration` со склонениями применяется к карточкам и островку. В плеере `formatPlaybackTime`: HH:MM:SS.

## API и хранение

- TMDB и Wyzie вызываются из браузера; `localStorage` хранит метаданные, дорожки, перевод слов/предложений и найденные ссылки с TTL. Ошибки хранения/квоты не обрушивают приложение.
- Wyzie ищется строго по IMDb ID. Для сериалов передаются оба параметра `season` и `episode`; кэш разделён по эпизодам.
- WEB-DL/BluRay имеют приоритет. SRT/WebVTT очищаются от HTML/ASS-тегов; русские реплики сопоставляются по пересечению интервалов.
- Согласно прямому запросу пользователя ключ Wyzie включён в `src/config.js` для браузерного режима: он публичен и доступен посетителям. Для секретного режима нужно перенести ключ в Worker secret `WYZIE_API_KEY`, очистить `WYZIE_API_KEY` в клиентском конфиге и заполнить `PROXY_WORKER_URL`. Старый `.env` не используется статическим приложением.

## Видео и Worker

Порядок поиска: TTL-кэш → точное соответствие в `src/data/streams.json` → VixSrc через Worker `/resolve`. Старый браузерный resolver удалён; дополнительных пакетов нет.

- Манифест streams.json по умолчанию пуст: чужое демонстрационное видео никогда не подставляется вместо фильма. Ключ: `movie:TMDB_ID:0:0` либо `tv:TMDB_ID:SEASON:EPISODE`.
- Нормализуются HLS и MP4, учитываются заголовки провайдера. Найденная ссылка кэшируется на 5 минут; при ошибке кэшированного потока происходит одно повторное разрешение. Если источников нет, выводится короткое сообщение о недоступности.
- Обнаружение источника ограничено 20 секундами, старт каждого маршрута — 15 секундами. Субтитры не блокируют старт. Смена эпизода/закрытие отменяет предыдущую загрузку.
- `cloudflare-worker.js` — самостоятельный Cloudflare ES Module без npm-пакетов. Маршруты: `/health`, `/resolve`, `/subs`, `/proxy`. CORS, GET/HEAD/OPTIONS, Range/206/416, потоковая передача MP4, переписывание вложенных HLS-плейлистов, сегментов, ключей и MAP, сохранение Referer и других заголовков.
- Worker запрещает локальные/IP-адреса и проверяет редиректы. `ALLOWED_ORIGIN` (список через запятую) ограничивает браузерные origin, `ALLOWED_HOSTS` — целевые домены при необходимости. Для поиска провайдеров список должен включать их домены. Ключ Wyzie не включается в возвращаемые Worker ссылки.
- Worker Free: 100 000 запросов в день на аккаунт; HLS-сегменты расходуют запросы. Это квота, не обещание неограниченного бесплатного видеохостинга. Источник и доступность каталога Worker сам не предоставляет.

## Плеер

- Немедленно открывается viewport-слой и запрашивается fullscreen в момент клика пользователя. Если браузер отклоняет fullscreen, остаётся полноэкранный по размеру окна слой.
- Через 3 секунды бездействия при воспроизведении скрываются панели и курсор. Движение мыши/тап показывает их; интерактивный перевод удерживает интерфейс видимым.
- Только у сериалов видны селекторы сезона/серии. Выбор обновляет видео и субтитры; stale-ответы не меняют текущую серию.
- Play/Pause, mute, громкость, CC, скорости 0.25/0.5/0.75/1/1.25/1.5/2x. Нижняя кнопка выхода из fullscreen удалена; выход через «Назад». Технические кнопки источников и подстройки субтитров убраны из интерфейса.
- Space — Play/Pause с preventDefault; KeyC — CC; KeyM — mute; стрелки — ±5 сек. В текстовых полях/селекторах горячие клавиши не перехватываются.
- Реплики видны только внутри start/end. Наведение/тап приостанавливают видео. Локальный словарь и нормализатор заполняют перевод синхронно, без ожидания сети; сетевой перевод слова и предложения обновляются независимо. Буквальная нулевая длительность операции не гарантируется — отсутствует сетевое ожидание при локальном совпадении.

## GitHub Pages

1. Загрузить исходный проект в GitHub, не добавляя `.env`, `node_modules/`, `data/`.
2. Settings → Pages → Source: **GitHub Actions**.
3. Workflow `.github/workflows/pages.yml` собирает dist без npm install и публикует при push в main либо вручную.
4. Все файлы приложения используют относительные пути и ES Module URL; поддерживается подпапка репозитория.
5. Локальная сборка: `npm run build:pages`. Публикуются только index.html, src/ и .nojekyll.

## Подключение Cloudflare

1. Создать Worker в своём бесплатном аккаунте Cloudflare, вставить `cloudflare-worker.js`, развернуть.
2. При секретном режиме добавить secret `WYZIE_API_KEY`, убрать ключ из клиентского config.js.
3. Задать публичный адрес Worker в `PROXY_WORKER_URL` (`src/config.js`) либо в GitHub Repository Variable `PROXY_WORKER_URL` для сборки.
4. В Worker задать `ALLOWED_ORIGIN=https://USERNAME.github.io` (без пути репозитория).
5. `/health` должен вернуть `{ok:true,app:"Lernish"}`. Повторно опубликовать Pages после изменения настроек.
6. `/resolve?tmdbId=862` должен вернуть HLS-источник. VixSrc уже подключён; дополнительные прямые ссылки можно добавить в streams.json.

## Проверки

- 13 автоматических проверок: склонения, разбор/очистка/сопоставление субтитров, синхронный словарь, TTL/ошибки localStorage, ключи эпизодов, преобразование источников, HLS rewrite, Worker Range/CORS/секреты, целостность каталога, интервалы плеера и относительные импорты/DOM ID.
- Проверены синтаксис JS-модулей и статическая сборка dist. CDN браузерной библиотеки ответил HTTP 200.
- Worker ещё не опубликован в аккаунте пользователя. Его код проверен через локальный Node-адаптер: Toy Story (862) и Friends S1E1 (1668) — master/variant HLS HTTP 200, видеосегменты Range HTTP 206. Получение источника ~0,5 с в этой сети (это не гарантия времени старта видео). Toy Story воспроизводился в Safari, позиция дошла примерно до 50 с. Pocoyo S1E1 (2437) — HTTP 404, отсутствие в каталоге источника.
- Публикация GitHub Pages и визуальная проверка нового интерфейса на физическом телефоне не выполнялись. Пакеты не устанавливались.

## Исправление плеера и источника — 27 ноября 2026

- Скорость, сезон и серия теперь используют собственный SelectMenu: крупные кнопки, графит/бронза, прокрутка, управление стрелками/Home/End/Escape, без системного iOS picker. Нижняя кнопка fullscreen удалена.
- VixSrc: запрос API по точному TMDB ID и эпизоду, чтение masterPlaylist без исполнения HTML, проксирование с Referer; английская аудиодорожка становится default. Ни iframe, ни чужое демо не подставляются.
- Кэш потока разделён по адресу прокси/фильму/эпизоду и живёт 5 минут; при ошибке кэшированного потока есть одно обновление. Медленный перебор старых провайдеров больше не запускается.
- Локальный server.js подключает cloudflare-worker.js для `/resolve`, `/proxy`, `/subs`, `/health`, читает `.env`, стримит тело ответа без накопления в памяти и отменяет upstream при отключении клиента. Только локально src/preview-config.js задаёт прокси текущего origin, включая HTTPS-туннель. В статической сборке этот файл пуст, требуется PROXY_WORKER_URL.
- Wyzie: живой запрос Toy Story HTTP 200 (~1,2 с), загрузка SRT HTTP 200; первая реплика 58,559 с. Перевод из словаря синхронный, русская дорожка даёт перевод предложения сразу; одинаковые параллельные сетевые переводы предложения объединяются.
- `npm run share` использует установленный cloudflared. Проверена временная ссылка: корень/health/resolve HTTP 200, URL HLS сохраняет HTTPS туннеля. Туннель требует включённого ноутбука; это не постоянная публикация.
- `npm test` и `npm run build:pages` прошли. Воспроизведение подтверждено в Safari на компьютере; физический iPhone и весь каталог не проверены. Доступность всех фильмов/серий не обещается, покрытие зависит от источника.

## Английский каталог и отказоустойчивость — 27 ноября 2026

- Все 60 фильмов и 48 сериалов: английские названия/описания получены из TMDB en-US и сохранены локально. Карточки, модальное окно и заголовок плеера используют titleEn; дополнительный дублирующий заголовок скрыт. TMDB-кэш сменил ключ, чтобы русские описания не возвращались из старого кэша. Сезоны/названия серий загружаются en-US. Повторная синхронизация: `node scripts/sync-english.mjs`.
- Плеер показывает HH:MM:SS, включая секунды и ведущие нули. Остальной интерфейс сохраняет русские склонения часов/минут.
- VixSrc отдаёт основной и резервный cf=0 маршруты. Резервный путь проверен на Toy Story: master/variant 200, сегмент 206 video/mp2t. Это два транспорта одного провайдера, не независимые каталоги.
- При ошибке — следующий маршрут, затем однократное обновление ссылок с сохранением времени. Зависшая буферизация ограничена 12 секундами, попытка старта — 15 секундами. После исчерпания автоматических попыток доступна кнопка «Повторить». Устаревшие HLS-ошибки не меняют новый фильм.
- Проверка покрытия API: 105/108 записей получили ссылки (все 60 фильмов и 45 первых эпизодов сериалов). Pocoyo, Hey Duggee, extr@ English не получили источник. Это проверка наличия ссылок, а не воспроизведения всех файлов/всех эпизодов. Подробности в локальном `data/source-coverage.json` (не публикуется).
- Исследованы независимые резервы VidZee и VidPrime. В проверенных ответах были 502, 401 и PNG вместо видеосегмента. Неработающие ссылки не добавлены. Полная доступность всего каталога не достигнута и не гарантируется.
- 13 автоматических проверок и статическая сборка проходят; тест отказов подтверждает сохранение позиции и отсутствие бесконечного автообновления. Пакеты не устанавливались.

## Уточнение тем — 27 ноября 2026

- Оранжевые/бронзовые акценты заменены синими во всём интерфейсе, включая плеер, ползунки, подсветку слов и выпадающие меню.
- Тёмная тема: графитово-синий фон с более заметными мягкими радиальными градиентами. Светлая: слегка бежевые фон/карточки, деликатный синий градиент без ярких пятен.
- Сохранены плавная смена темы, анимации карточек/модального окна/плеера и prefers-reduced-motion; добавлен лёгкий отклик на нажатие вкладок и меню.
- Источники видео в этой правке не менялись. Проверка 105/108 означает наличие ссылок API, а не гарантию воспроизведения всего каталога.
- Для временной ссылки: npm start и npm run share в двух терминалах из папки проекта; ноутбук и оба процесса должны оставаться включёнными.

## Профиль, Firebase и доступ — 27 ноября 2026

- Добавлены профиль справа в шапке, увеличенный логотип, избранное и словарь с отметкой выученных слов. Гостевые данные хранятся в браузере, данные вошедших пользователей — в личных коллекциях Firestore; автоматического переноса гостевых записей нет.
- Качество Auto/доступные разрешения и скорость используют собственные меню сайта и одинаковые размеры кнопок. Hls.js переключает уровень; Safari получает отфильтрованный master playlist. Если источник не предлагает разрешений, выбор качества отключён. Текст ожидания — «Загрузка...».
- Firebase Lernish `lernish-71a38`: Email/Password включён; создана Firestore (default), eur3, бесплатный Spark. Правила из firestore.rules опубликованы. Создан единственный документ admins/bakdaulet240708@gmail.com: enabled=true (boolean). Других администраторов не добавляли. Для роли требуется вход в сайт с подтверждённым email; вход в консоль Firebase не регистрирует аккаунт сайта автоматически.
- Админка доступна только роли admins. Поиск зарегистрированного пользователя по email, независимые movieUntil/tvUntil, сроки 7/14 дней и 1/6/12 календарных месяцев, транзакционное продление от действующего срока, отзыв, список по 25 записей и обновление оставшегося времени раз в минуту. Клиенты не могут назначать себе роль или менять доступ.
- До выдачи доступа просмотр закрыт, показывается окно с WhatsApp https://wa.me/77064248246. Каталог и личные списки доступны без покупки доступа. Проверка ведётся отдельно для фильмов и сериалов.
- Worker и локальный Node-адаптер проверяют Firebase ID token, подтверждённый email и сроки Firestore. HLS/MP4/субтитры используют зашифрованные AES-GCM билеты, привязанные к URL; токен не передаётся открытым параметром. Каждый сегмент проверяет срок; отзыв учитывается максимум через 60 секунд, уже буферизованное видео не отзывается. Это контроль доступа приложения, не DRM внешних источников.
- REQUIRE_ACCESS=true включён; .env содержит локальный SESSION_SECRET и не публикуется. Для облачного запуска обязательны FIREBASE_API_KEY, FIREBASE_PROJECT_ID, SESSION_SECRET и WYZIE_API_KEY в Worker. Без настройки облачного Worker защищённый просмотр на Pages не заработает.
- 16 автоматических проверок пройдены, статическая сборка проходит. Проверены календарные сроки, HLS-качество, шифрование/подмена/истечение билета и запрет анонимного доступа. Полный сценарий входа/выдачи доступа под реальными аккаунтами и физический iPhone ещё не проверены; требуется регистрация владельца с его собственным паролем и подтверждением email. Пакеты не устанавливались; облачный Worker и новая версия Pages в этом проходе не публиковались.

## Страница профиля, поиск и плеер — 27 ноября 2026

- Профиль стал отдельной страницей #profile с шапкой, никнеймом, аватаром и вертикальной навигацией: избранное (по умолчанию), слова, админ панель (только действующему администратору). Регистрация: никнейм, email, пароль и повтор пароля; подтверждение письмом. Для гостя нажатие на профиль или фильм открывает формы входа/регистрации.
- Аватар: предпросмотр, перетаскивание, масштаб и доступные с клавиатуры координаты обрезки; сжатый JPEG 192×192 сохраняется в users/{uid}/profile/main, доступен только владельцу. Есть удаление аватара. Соответствующие Firestore rules опубликованы; админские права не менялись. Новый Storage/billing не подключался.
- Избранное: небольшая красная корзина, синяя анимированная кнопка сохранённого фильма. Слова: перевод рядом, пример, «Учу»/«Выучено»/«Все», режим самопроверки со скрытыми переводами.
- Общий поиск в шапке и профиле по обоим каталогам: регистр, диакритика, ё/е, мягкий/твёрдый знак, пунктуация и одна опечатка в словах от 4 букв; подсказки и клавиатура. Поиск локальный, без сетевого ожидания. Созданы два прозрачных SVG-знака Lernish (L + play) со сменой через opacity при переключении темы.
- Таймлайн поддерживает мышь/тач, захват указателя, мгновенный предпросмотр позиции и один seek после отпускания; обновление прогресса без CSS-задержки. HLS начинает с низкого уровня, затем работает автоадаптация; буфер ограничен. Скорость реального запуска по-прежнему зависит от сети и источника.
- Английские субтитры отображаются сразу после загрузки, не ждут русскую дорожку. Добавлена сохраняемая индивидуально для фильма/серии коррекция ±0.5 с и сброс. Гарантировать совпадение всех внешних релизов автоматически нельзя: требуется соответствующая версия дорожки.
- Словарь дополнен сокращениями; сетевые запросы одинаковых слов объединяются. Ответ, повторяющий английское слово, больше не считается переводом; исправлен кэш переводов и сохранение слова до завершения перевода.
- По просьбе владельца сайт в браузере не проверялся. Существующие 16 тестов и статическая сборка прошли; проверен синтаксис изменённых модулей. Регистрация, обрезка и мобильный интерфейс требуют пользовательской проверки. Пакеты не устанавливались, сайт не публиковался.

## Уточнение профиля и мобильной версии — 27 ноября 2026

- Подключены присланные PNG-логотипы: тёмный знак для светлой темы, светлый для тёмной; плавное переключение сохранено. Исходные изображения скопированы без изменения.
- Поиск удалён из шапки профиля. Справа от никнейма — настройки: обрезка/смена/удаление аватара и смена никнейма через Firebase Auth. Выход находится под аватаром; статусы доступа вынесены под данные пользователя. Регистрационные вкладки выровнены, кнопка закрытия скруглена.
- Избранное и словарь обновляются локально сразу; записи по одному элементу отправляются последовательно, ошибки откатывают состояние. Галочка избранного убрана, активность показана плавной синей заливкой. Слова стали компактными карточками, на широком экране — в колонках.
- Таймлайн: исправлены absolute-позиция заполнения и обрезание круглого бегунка. Перевод остаётся открыт при переходе с субтитра на карточку, фокусе/клике по сохранению; есть кнопка продолжения.
- На телефоне разделы каталога и тема находятся в плавном меню, рядом — аватар. Поиск открывается круглой кнопкой с лупой возле логотипа. Навигация профиля на телефоне горизонтальная, блок данных компактный.
- Firebase rules и список администраторов не менялись. Проверки ограничены синтаксисом, 17 автоматическими тестами и сборкой; визуальная проверка сайта и физического телефона не выполнялась. Новые пакеты не устанавливались, публикации сайта не было.

- Уточнение перевода: кнопка «Продолжить» удалена; после ухода мыши карточка закрывается через 1,8 с, вход на карточку отменяет закрытие. Сохранение слова меняет текст на «Сохранено» с мягким появлением; на телефоне продолжение остаётся по тапу на видео.

- Перевод: задержка ухода мыши уменьшена до 0,5 с. Hls.js: буфер вперёд 90 с, осторожнее повышение качества, при остановке в Auto выбирается более лёгкий следующий сегмент без сброса буфера. Перезапуск при долгом ожидании отложен до 20 с; перерисовка таймлайна ограничена 10 раз/с. Это настройки устойчивости; фактическая причина сетевых остановок и живое воспроизведение в этом проходе не проверялись.

- Убрано блокирующее await initAccount() перед открытием карточки: локальные данные показываются немедленно, TMDB дополняет их в фоне. До завершения загрузки аккаунта сохранение и просмотр недоступны; проверка доступа перед видео сохранена.

## Расширение каталога и сокращение ожидания — 28 ноября 2026

- Добавлены 12 фильмов и 12 сериалов: всего 72 фильма и 60 сериалов. Английские метаданные, IMDb ID, постеры и структура сезонов получены из TMDB; уровни — ориентировочная редакционная оценка сложности. Повторяемый скрипт `node scripts/expand-catalog.mjs` сохраняет существующие записи и пропускает дубликаты.
- После 400 мс в открытой карточке при наличии доступа начинается подготовка ссылки VixSrc; нажатие «Смотреть» использует тот же запрос/кэш. Видео заранее не скачивается. Одновременные проверки Firebase для видео и субтитров объединены без ослабления контроля доступа. Hls.js при восстановлении сразу запрашивает нужную позицию, а не начало фильма.
- Wyzie переведён на актуальный sub.wyzie.io; поиск ограничен EN/RU, исключены помеченные машинные дорожки. Учитываются оценки релиза/качества, отбрасываются явно неверные серии/язык/тайминги. Ожидание одного файла ограничено 6 с перед резервным кандидатом. Это эвристика: совпадение WEB-DL/BluRay не гарантирует совпадения конкретной версии видео.
- Английские реплики кэшируются сразу, независимо от готовности русской дорожки. Поздняя русская дорожка дополняет те же объекты реплик, не сбрасывая открытый перевод. Мимолётные пересечения EN/RU больше не считаются достаточным совпадением. При обновлении видеоссылки готовые субтитры сохраняются; типографские апострофы корректно разбираются в словах.
- Проверки: 19 тестов, синтаксис изменённых модулей, git diff --check и сборка Pages прошли. Живой Node-вызов Worker: Toy Story 2 и Severance S1E1 — resolve/master 200, сегменты Range 206 (~1.7/~1.5 с на цепочку запросов); Wyzie Toy Story — 200, 1103 EN-реплики (~1.5 с). Это не измерение времени появления первого кадра и не подтверждение просмотра без остановок. Проверка сети выполнялась с отдельным тестовым env, рабочие правила доступа не отключались.
- Длительное воспроизведение, весь каталог и мобильный браузер не проверялись. Зависимость от внешнего источника и необходимость подбора/ручной поправки отдельных дорожек остаются. Пакеты не устанавливались, публикация не выполнялась. Для локального просмотра новых серверных изменений перезапустить `npm start`; действующий туннель можно оставить открытым.

## Исправление облачного просмотра — 2 декабря 2026

- Подтверждена причина массового отказа: VixSrc отвечает 200 с локальной сети, но 403 из Cloudflare и Vercel. Изменение буфера это не устраняет. Каталог 180 фильмов/120 сериалов и дизайн сохранены.
- Подготовлен основной источник VidLink через отдельный проект Vercel `lernish-media`, адрес https://lernish-media.vercel.app. VidLink запрашивается по TMDB ID/сезону/серии; HLS и необходимые заголовки проходят через защищённый прокси. VixSrc оставлен в коде как явно выбираемый вариант VIDEO_PROVIDER=vixsrc, но по умолчанию не используется. Доступ Firebase не отключался. GitHub Pages использует новый API; старые Cloudflare Workers и другие проекты не менялись.
- VidLink использует внешний enc-dec.app для получения идентификатора; результат кэшируется до 30 минут. Поддерживаются HLS и MP4, неподдерживаемый формат не выдаётся как рабочий. Английские субтитры от того же источника имеют приоритет над Wyzie. Совпадение всех дорожек/версий и наличие всего каталога не гарантируется.
- Перевод предложения теперь выполняется по точному английскому тексту с отдельным кэшем v3. Подстановка соседней русской реплики удалена. Устаревший ответ не заменяет перевод другой реплики. Отрицательные сокращения (don't, wasn't и др.) не превращаются в утвердительные слова. Скорость/качество сетевого перевода всё ещё зависят от MyMemory и его квот.
- Проверка входа/доступа не ждёт записи профиля и загрузки слов/избранного. Пока личные списки загружаются, их изменение заблокировано во избежание перезаписи; отображается состояние загрузки. Сохранение аватара отображается оптимистично и откатывается при ошибке. Админские действия показывают ожидание немедленно, используют результат транзакции без повторного чтения документа и полного обновления списка. Фактический доступ выдаётся только после серверного подтверждения.
- 20 тестов, синтаксис и сборка прошли. До финальной публикации проверен VidLink из Vercel: API 200, HLS 200, первый медиафайл 200 (первоначальный диагностический скрипт ошибочно принял его за вложенный плейлист; исправлена интерпретация). Полноценное декодирование в браузере и длительный просмотр ещё не подтверждены. Диагностический endpoint удалён из итогового backend. По просьбе владельца после публикации сайт не тестируется.
- Секреты Firebase/Wyzie/SESSION_SECRET сохранены в production environment только проекта lernish-media. Бесплатный хостинг имеет квоты; это не безлимитная видеоплатформа. Пакеты проекта не устанавливались. Для обновления backend: `node scripts/prepare-backend.mjs`, затем Vercel CLI `deploy backend --project lernish-media --prod --yes`. Frontend обновляется существующим workflow GitHub Actions. При необходимости API можно переопределить переменной репозитория LERNISH_API_URL.

### 2026-12-02 — Expanded learning catalogue
- Catalogue: 420 movies (70 per level) and 300 series (50 per level), 720 unique media records in total. Existing records keep their IDs; classifications were corrected where conversational speed, idioms or specialist vocabulary were too difficult for the previous level. Apocalypto was replaced because its dialogue is in Yucatec Maya, despite TMDB's English language label.
- Levels are editorial learning recommendations, not official CEFR certifications: Beginner uses simple, repetitive and visually supported stories; Elementary adds everyday dialogue; B1/B2 add faster conversation and genre vocabulary; C1/C2 add accents, dense idioms, professional language and cultural references. Even Beginner films may require English subtitles and guidance.
- English metadata/posters, IMDb/TMDB IDs and released season structures were retrieved from TMDB. Curated title/year candidates live in scripts/catalog-seeds.json. scripts/expand-catalog.mjs checks exact title/year matches, deduplicates IDs, caches metadata locally and writes only when all twelve quotas are satisfied.
- Playback sources, backend, player, subtitle timing/translation, access rules and design were not changed. The catalogue uses the existing playback and subtitle pipeline; availability of every new movie/episode has NOT been tested. The owner will check playback and request targeted fixes.
- Validation: exact counts per level, unique IDs, English descriptions, required metadata and seasons; static GitHub Pages build passed. Only the frontend catalogue needs publication.

### 2026-12-03 — Mobile usability and 1,500-title catalogue
- Mobile search now keeps results when the keyboard is dismissed. Only selection, Close, Escape or a backdrop dismissal closes them; input focus styles belong to a separate input row rather than the tall results container. Dialog contents scroll within the available viewport.
- Removed the generic Saving message during account sign-in/registration. Profile navigation labels are centred on desktop and mobile.
- Mobile player CSS uses 44px touch targets, smaller icons/type and compact spacing, explicit two-row controls on narrow portrait screens and one row in landscape. Subtitle positioning accommodates the controls. Playback JavaScript, stream sources, backend, translation and timing code are unchanged.
- Added short aperture/dialog and navigation/poster highlight animations with reduced-motion support; no continuous animation.
- Catalogue now contains 900 movies (150 per level) and 600 series (100 per level). All 720 previously published titles remain. Additions combine curated lists with popular English-language TMDB discovery; new movie-franchise additions are capped at three records per collection, and adult animated comedies were moved out of elementary/conversational beginner groups.
- Levels remain editorial/genre-based learning estimates, not formally assessed CEFR levels. Exact title IDs, English posters/descriptions, IMDb links, released season data, counts and duplicates were checked. Availability of each new video/subtitle has not been tested.
- Checks: search keyboard-dismissal/close behaviour in a lightweight DOM mock, modified JavaScript syntax, catalogue invariants, unchanged playback source files and GitHub Pages build. Physical iPhone layout/touch testing remains for the owner. Publication: frontend only via main/GitHub Pages.

### 2026-12-03 — Single-row mobile player controls
- Replaced the two-row mobile toolbar with one row: play/pause, sound, time, CC and settings. Icons use lighter, unboxed styling with 44px touch areas.
- Quality, speed and subtitle timing move into a compact settings popover on phones. Existing DOM controls/listeners are reused and return to their original positions on desktop; playback, backend and subtitle logic remain unchanged. The settings menu supports outside-tap/Escape dismissal and keeps the existing auto-hide UI visible while open.
- JavaScript syntax and static build passed. Physical-device interaction was not tested.

### 2026-12-03 — Mobile top-bar settings
- Moved the existing CC toggle and settings menu together to the top-right of the mobile player. Quality/speed/timing controls remain in the menu, which now opens downward. Bottom toolbar contains only play/pause, sound, time and the timeline. Desktop placement and playback behaviour are unchanged; touch targets remain 44px.
- Syntax check and Pages build passed; physical-device testing remains with the owner.

### 2026-12-03 — Temporary winter event
- Added a Santa hat overlay to the header logo and procedural fluffy evergreen/silver tinsel around the header, page edges and lower corners, with subtle sway and warm/cool glowing lights.
- Layered continuous snowfall uses varied depth, drift and speed. Decoration ignores all pointer/touch input. Snow and garland animation stop and hide while a movie detail card or player is open, and pause in background tabs. Reduced-motion preferences show a still scene.
- No user-facing toggle or automatic expiration: remove only when the owner requests it. Decoration is isolated in src/seasonal; playback, subtitles and catalogue are unchanged.
- Performance: cropped pre-rendered garland strips, capped pixel ratio and particle counts, approximately 30fps. Syntax, lightweight render/pause/resume smoke checks and Pages build passed; visual appearance was not browser-tested.

### 2026-12-03 — Winter visual revision
- Replaced edge-frame tinsel with suspended viewport-fixed swags and corner drapes; larger, brighter and more frequent lights. Added a separate gently glowing garland under the profile header.
- Replaced the striped hat with a shaded folded fabric/fur SVG asset. Increased snow density, flake size and contrast, retaining particle/refresh limits and playback suppression.
- Syntax and static build checked; no playback or account changes.
