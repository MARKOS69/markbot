// MarkBot dashboard page.
//
// This page decides nothing about who may do what: every request goes to the dashboard service
// with the visitor's Discord login, and the service (and after it the bot) checks that login and
// every value. Changing things here, in the address bar or in the browser's tools only changes
// what this page asks for, never what it is allowed.
//
// Everything that comes from Discord (server, channel and role names) is put on the page as plain
// text with textContent, never as HTML.
(() => {
  'use strict';

  // Never run inside another site's frame: a page that wraps this one could trick a visitor into
  // clicking Save on settings they cannot see properly.
  if (window.top !== window.self) {
    document.body.textContent = 'Open the MarkBot dashboard in its own tab.';
    return;
  }

  const CLIENT_ID = '788825559755915284';
  const API = 'https://markbot-dashboard.markos-thera-business.workers.dev';
  // Discord only sends people back to the exact address registered for the bot (…/dashboard),
  // so the same one is sent whether the page was opened with or without .html
  const REDIRECT = location.origin + location.pathname.replace(/\/dashboard(\.html)?\/?$/, '/dashboard');
  const INVITE =
    'https://discord.com/api/oauth2/authorize?client_id=' +
    CLIENT_ID +
    '&permissions=1464973258486&scope=applications.commands%20bot';
  const TEXT = [0, 5];
  const VOICE = [2, 13];

  // How the modules are grouped on a server's page, and which of them have a settings page.
  const GROUPS = [
    { title: 'Members', ids: ['welcome', 'goodbye', 'departures', 'autorole'] },
    { title: 'Messages', ids: [] }, // pages only: see the extras in drawModules
    { title: 'Community', ids: [] },
    { title: 'Music and voice', ids: ['music', 'voice'] },
    { title: 'Moderation and tools', ids: ['moderation', 'info', 'util', 'math', 'text'] },
    { title: 'Fun', ids: ['fun', 'economy', 'image', 'anime', 'nsfw'] },
    { title: 'Other', ids: null }, // anything the bot adds later
  ];
  const SETTINGS_OF = {
    welcome: 'welcome',
    goodbye: 'goodbye',
    autorole: 'members',
    music: 'music',
    voice: 'voice',
    moderation: 'modlog',
    economy: 'economy',
  };

  const $ = (id) => document.getElementById(id);
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const views = ['login', 'servers', 'settings'];
  const show = (name) => views.forEach((view) => ($('view-' + view).hidden = view !== name));

  function notice(text, kind) {
    const box = $('notice');
    box.hidden = !text;
    box.textContent = text || '';
    box.className = 'notice' + (kind ? ' ' + kind : '');
  }

  /** Only pictures from Discord's own image server are ever shown. */
  const safePicture = (url) => typeof url === 'string' && url.startsWith('https://cdn.discordapp.com/');
  /** Animated avatars and icons (their name starts with a_) are shown moving, as a GIF. */
  const animated = (url) =>
    safePicture(url) && /\/a_[a-z0-9]+\.(png|webp)(\?|$)/i.test(url)
      ? url.replace(/\.(png|webp)(\?|$)/i, '.gif$2')
      : url;
  function setImage(img, url) {
    if (!img) return; // an older copy of the page that the browser kept
    url = animated(url);
    if (safePicture(url)) {
      img.src = url;
      img.hidden = false;
    } else {
      img.removeAttribute('src');
      img.hidden = true;
    }
  }

  // ---- logging in -----------------------------------------------------------------------------

  // Where the login is kept: in this tab only (forgotten when the tab is closed), or, when the
  // visitor ticked "Remember me", in this browser until the login runs out (a week at most).
  // Either way it never leaves this browser except to be checked, and "Log out" removes it.
  const tab = window.sessionStorage;
  const kept = window.localStorage;
  const remembered = () => kept.getItem('mb-remember') === '1';
  let current = null; // the server whose settings are open: { id, features, off, loaded }
  let panel = 'overview'; // the tab that is open, kept when switching to another server
  // What the service said about each server opened since the page loaded. Switching back to one
  // shows this straight away and checks for news behind it. Forgotten on log out and on reload.
  const seen = new Map();
  let me = { name: 'New member', avatar: null }; // the visitor, used as the example member in previews
  let goodbyeKind = 'left'; // which goodbye card the preview shows
  let nitro = true; // whether the example member in the previews has a profile banner
  let lastTarget = null; // the channel and ping picked for posting rules and announcements, per open server
  const CARD_KINDS = ['welcome', 'goodbye', 'boost'];
  const CARD_PARTS = ['banner', 'avatar', 'info'];
  const MAX_IMAGE = 8 * 1024 * 1024;
  // A server's own pictures for its cards: kind -> { token, url } (url is a picture held in this
  // tab only). Kept apart from "current" so that a picture just uploaded survives a redraw.
  let pictures = {};
  function dropPictures() {
    for (const picture of Object.values(pictures)) if (picture && picture.url) URL.revokeObjectURL(picture.url);
    pictures = {};
  }
  let opening = 0; // which server was asked for last: an answer for an earlier click is dropped
  let servers = []; // the servers this visitor can open, for the switcher
  const store = {
    getItem: (key) => tab.getItem(key) ?? kept.getItem(key),
    setItem: (key, value) => (key !== 'mb-state' && remembered() ? kept : tab).setItem(key, value),
    removeItem: (key) => {
      tab.removeItem(key);
      kept.removeItem(key);
    },
  };

  function randomText() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function login() {
    // "state" is sent along and has to come back unchanged: a login somebody else started
    // (a link they sent you) is thrown away
    const state = randomText();
    store.setItem('mb-state', state);
    // the choice has to survive the trip to Discord and back
    if ($('remember').checked) kept.setItem('mb-remember', '1');
    else kept.removeItem('mb-remember');
    const url = new URL('https://discord.com/oauth2/authorize');
    url.search = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'token',
      scope: 'identify guilds',
      redirect_uri: REDIRECT,
      state,
    }).toString();
    location.assign(url.toString());
  }

  function logout(message) {
    store.removeItem('mb-token');
    store.removeItem('mb-until');
    kept.removeItem('mb-remember');
    $('remember').checked = false;
    $('who').hidden = true;
    current = null;
    opening++; // answers still on their way are for nobody now
    seen.clear();
    dropPictures();
    openMenu(false);
    $('savebar').hidden = true;
    show('login');
    notice(message || '', message ? 'bad' : '');
  }

  /** Picks the login out of the address after Discord sent the visitor back, and cleans the address. */
  function readLogin() {
    if (!location.hash || location.hash.length < 2) return;
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname); // the login never stays in the address bar
    const expected = store.getItem('mb-state');
    store.removeItem('mb-state');
    if (params.get('error')) return notice('The Discord login was cancelled.', 'bad');
    const token = params.get('access_token');
    if (!token) return;
    if (!expected || params.get('state') !== expected)
      return notice('That login did not start on this page, so I ignored it. Log in again.', 'bad');
    if (!/^[A-Za-z0-9._-]{20,120}$/.test(token)) return;
    const seconds = Math.min(Number(params.get('expires_in')) || 3600, 604800);
    store.setItem('mb-token', token);
    store.setItem('mb-until', String(Date.now() + seconds * 1000));
  }

  function token() {
    const until = Number(store.getItem('mb-until')) || 0;
    if (until < Date.now()) return null;
    return store.getItem('mb-token');
  }

  async function api(path, body) {
    const login = token();
    if (!login) {
      logout();
      throw new Error('logged-out');
    }
    let response;
    try {
      response = await fetch(API + path, {
        method: body ? 'POST' : 'GET',
        headers: body
          ? { Authorization: 'Bearer ' + login, 'Content-Type': 'application/json' }
          : { Authorization: 'Bearer ' + login },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new Error('I could not reach the dashboard service. Check your connection and try again.');
    }
    let data = {};
    try {
      data = await response.json();
    } catch {
      // not JSON: treated as an error below
    }
    if (response.status === 401) {
      logout('Your Discord login ran out. Log in again.');
      throw new Error('logged-out');
    }
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.');
    return data;
  }

  // ---- the list of servers --------------------------------------------------------------------

  /** One card: a blurred copy of the icon as a banner, the icon in a circle, the name and a button. */
  function serverCard(guild, action) {
    const card = make('div', 'server-card' + (action.add ? ' add' : ''));
    const banner = make('div', 'banner');
    if (safePicture(guild.icon)) {
      const blur = make('img', 'blur');
      blur.alt = '';
      blur.src = guild.icon; // the still picture: a blurred banner does not need to move
      const icon = make('img', 'icon');
      icon.alt = '';
      icon.src = animated(guild.icon);
      banner.append(blur, icon);
    } else {
      banner.append(make('span', 'icon', String(guild.name).trim().slice(0, 1).toUpperCase() || '?'));
    }
    const row = make('div', 'server-row');
    const text = make('div', 'text');
    text.append(make('div', 'name', guild.name), make('div', 'role', guild.role || ''));
    row.append(text, action.element);
    card.append(banner, row);
    return card;
  }

  async function showServers() {
    notice('');
    show('servers');
    const list = $('servers');
    const others = $('others');
    list.replaceChildren();
    others.replaceChildren();
    $('others-title').hidden = true;
    $('servers-note').textContent = 'Loading your servers…';
    let data;
    try {
      data = await api('/api/guilds');
    } catch (error) {
      if (error.message !== 'logged-out') notice(error.message, 'bad');
      $('servers-note').textContent = '';
      return;
    }

    $('who').hidden = false;
    $('who-name').textContent = data.user.name;
    const avatar =
      /^[a-z0-9_]{6,64}$/i.test(String(data.user.avatar)) && /^\d{5,25}$/.test(String(data.user.id))
        ? 'https://cdn.discordapp.com/avatars/' + data.user.id + '/' + data.user.avatar + '.png?size=128'
        : null;
    // the profile banner, which the real cards show across the top (members without one get none)
    const banner =
      /^[a-z0-9_]{6,64}$/i.test(String(data.user.banner)) && /^\d{5,25}$/.test(String(data.user.id))
        ? 'https://cdn.discordapp.com/banners/' + data.user.id + '/' + data.user.banner + '.png?size=600'
        : null;
    me = { name: String(data.user.name || 'New member'), avatar, banner };
    setImage($('who-avatar'), avatar);
    setImage($('me-avatar'), avatar);
    if ($('me-hello')) $('me-hello').textContent = 'Welcome back, ' + data.user.name;
    // the bot's own picture, if it was changed since this page was made
    if (data.bot && safePicture(data.bot.avatar) && $('brand-avatar'))
      $('brand-avatar').src = animated(data.bot.avatar);

    servers = data.guilds;
    for (const guild of data.guilds) {
      const go = make('button', 'primary', 'Open');
      go.type = 'button';
      go.addEventListener('click', async () => {
        panel = 'overview';
        go.disabled = true;
        go.textContent = 'Opening…';
        await showSettings(guild.id);
        go.disabled = false;
        go.textContent = 'Open';
      });
      list.append(serverCard(guild, { element: go }));
    }
    $('servers-note').textContent = data.guilds.length
      ? 'Servers where you have Manage Server and MarkBot is a member.'
      : 'MarkBot is not in any server where you have Manage Server yet.';

    // servers you manage where the bot is not: offer to add it there
    const missing = Array.isArray(data.others) ? data.others : [];
    $('others-title').hidden = !missing.length;
    for (const guild of missing) {
      const add = make('a', 'button', 'Add MarkBot');
      add.href = INVITE + '&guild_id=' + encodeURIComponent(guild.id) + '&disable_guild_select=true';
      add.rel = 'noopener noreferrer';
      add.target = '_blank';
      others.append(serverCard(guild, { element: add, add: true }));
    }
  }

  // ---- one server's settings ------------------------------------------------------------------

  function option(value, label, { disabled = false } = {}) {
    const element = make('option', '', label);
    element.value = value;
    element.disabled = disabled;
    return element;
  }

  /**
   * Fills a drop-down.
   * @param {Array<[string, string]>} first fixed choices such as ["", "Off"]
   * @param {Array<{id: string, label: string, disabled?: boolean}>} items
   * @param {string} selected the value to select; if it is none of the choices (a private channel
   *   this visitor may not see), it is kept as an extra choice so that saving does not change it
   */
  function fill(select, first, items, selected, hiddenLabel) {
    select.replaceChildren();
    for (const [value, label] of first) select.append(option(value, label));
    // channels are listed under the category they are in, like in Discord
    const groups = new Map();
    for (const item of items) {
      let into = select;
      if (item.group) {
        if (!groups.has(item.group)) {
          const group = document.createElement('optgroup');
          group.label = item.group;
          groups.set(item.group, group);
          select.append(group);
        }
        into = groups.get(item.group);
      }
      into.append(option(item.id, item.label, { disabled: item.disabled }));
    }
    const wanted = selected === null || selected === undefined ? '' : String(selected);
    if (![...select.options].some((entry) => entry.value === wanted))
      select.insertBefore(option(wanted, hiddenLabel), select.querySelector('optgroup'));
    select.value = wanted;
  }

  /**
   * True while there are changes that are neither saved nor discarded. The save bar then draws
   * attention to itself, and whatever was about to happen (another page, another server) does not.
   */
  function unsavedBlocks() {
    if (!current || !current.loaded || !Object.keys(changes()).length) return false;
    const bar = $('savebar');
    bar.hidden = false;
    setStatus('Careful: you have unsaved changes. Save or discard them first.', 'bad');
    bar.classList.remove('nudge');
    void bar.offsetWidth; // so the little shake plays again on every try
    bar.classList.add('nudge');
    setMenu(false);
    return true;
  }

  function showPanel(name) {
    // like Discord's own settings: no leaving a page with changes that are not saved or discarded
    if (name !== panel && unsavedBlocks()) return;
    for (const section of $('form').querySelectorAll('section[data-panel]'))
      section.hidden = section.dataset.panel !== name;
    panel = name;
    for (const button of $('sidenav').querySelectorAll('button'))
      button.classList.toggle('on', button.dataset.panel === name);
    // on a phone the menu is a drawer: its button names the page that is open
    const current = $('sidenav').querySelector('button.on');
    $('menu-label').textContent = current ? current.textContent.trim() : 'Menu';
    setMenu(false);
    window.scrollTo(0, 0);
  }

  /** Opens or closes the phone menu (the side menu as a drawer). */
  function setMenu(open) {
    $('view-settings').classList.toggle('menu-open', open);
    $('menu-toggle').setAttribute('aria-expanded', String(open));
    $('scrim').hidden = !open;
  }

  /** What is still missing on a module that is on but cannot do anything yet. */
  const TODO_OF = {
    welcome: 'No channel picked yet',
    goodbye: 'No channel picked yet',
    autorole: 'No role picked yet, so nothing is given',
    voice: 'No join channel picked yet',
  };

  // The bot's own icon tiles (the icons folder), by what they stand for. Anything without one
  // keeps its ordinary emoji.
  const TILES = {
    welcome: 'welcome',
    goodbye: 'goodbye',
    departures: 'mod',
    autorole: 'autorole',
    voice: 'voice',
    music: 'music',
    moderation: 'mod',
    fun: 'fun',
    image: 'image',
    anime: 'anime',
    text: 'text',
    'animated-text': 'animated',
    files: 'files',
    math: 'math',
    info: 'info',
    util: 'util',
    nsfw: 'nsfw',
    manager: 'features',
    buttonroles: 'buttonroles',
    boost: 'boost',
    levels: 'levels',
    modlog: 'modlog',
    warnings: 'warnings',
    playlists: 'playlists',
    rulespost: 'text',
    announcepost: 'info',
    custom: 'image',
    timed: 'util',
    tags: 'files',
    giveaways: 'vote',
    tickets: 'info',
    alerts: 'features',
    community: 'fun',
    servertools: 'manager',
    forms: 'files',
    safety: 'mod',
    economy: 'economy',
  };
  /** The square icon of a card or a row: the tile for 
ame, or the emoji. */
  function tileIcon(name, emoji) {
    const box = make('div', 'module-icon');
    if (Object.hasOwn(TILES, name)) {
      const picture = make('img');
      picture.alt = '';
      picture.src = 'icons/' + TILES[name] + '.png';
      box.classList.add('tile');
      box.append(picture);
    } else box.textContent = emoji;
    return box;
  }

  /** A card on the overview for something that has a settings tab but no on/off module switch. */
  function extraCard(extra) {
    const card = make('div', 'module' + (extra.state === 'off' ? ' off' : ''));
    const top = make('div', 'module-top');
    top.append(
      tileIcon(extra.tile, extra.emoji),
      make(
        'span',
        'chip' + (extra.state === 'off' || extra.state === 'idle' ? ' off' : extra.state === 'setup' ? ' setup' : ''),
        extra.chip,
      ),
    );
    const actions = make('div', 'module-actions');
    if (extra.toggle) {
      // the same switch as on its settings tab
      const toggle = make('label', 'switch');
      const input = make('input');
      input.type = 'checkbox';
      input.checked = $(extra.toggle).checked;
      input.setAttribute('aria-label', extra.label + ' on or off');
      input.addEventListener('change', () => ($(extra.toggle).checked = input.checked));
      toggle.append(input, make('i'), make('span', '', input.checked ? 'On' : 'Off'));
      actions.append(toggle);
    }
    const setup = extra.state === 'setup';
    const open = make('button', setup ? 'setup' : 'ghost', setup ? 'Set up' : 'Settings');
    open.type = 'button';
    open.addEventListener('click', () => showPanel(extra.panel));
    actions.append(open);
    card.append(top, make('h3', '', extra.label), make('p', '', extra.about));
    if (setup && extra.todo) card.append(make('p', 'todo', extra.todo));
    card.append(actions);
    return card;
  }

  /** Draws the module cards from what the form holds right now. */
  function drawModules() {
    if (!current) return;
    const now = read();
    const box = $('modules');
    const byId = new Map(current.features.map((feature) => [feature.id, feature]));
    const used = new Set();
    box.replaceChildren();
    let on = 0;

    // The parts of the bot that are set up rather than switched on and off: they get a card here
    // too, so the overview shows everything the bot does.
    const panelCount = now.rolePanels.length;
    const extras = [
      {
        group: 'Members',
        emoji: '🔘',
        label: 'Button roles',
        tile: 'buttonroles',
        about: 'Messages with buttons that let members pick their own roles · /buttonroles',
        state: panelCount ? 'active' : 'setup',
        todo: 'No panel made yet',
        chip: panelCount ? panelCount + ' panel' + (panelCount === 1 ? '' : 's') : 'Needs setup',
        panel: 'roles',
      },
      {
        group: 'Members',
        emoji: '💎',
        label: 'Boost cards',
        tile: 'boost',
        about: 'A thank-you card when someone boosts the server · /server boostcard',
        state: now.boostChannel ? 'active' : 'setup',
        todo: 'No channel picked yet',
        chip: now.boostChannel ? 'Active' : 'Needs setup',
        panel: 'boost',
      },
      {
        group: 'Members',
        emoji: '⭐',
        label: 'Levels and XP',
        tile: 'levels',
        about: 'XP for chatting, level cards and a leaderboard · /level, /leaderboard, /levels',
        state: now.levels ? 'active' : 'off',
        chip: now.levels ? 'Active' : 'Off',
        toggle: 'levels',
        panel: 'levels',
      },
      {
        group: 'Moderation and tools',
        emoji: '📋',
        label: 'Mod log',
        tile: 'modlog',
        about: 'Notes bans, kicks, timeouts, warnings, cleared messages and slowmode in a channel · /server modlog',
        state: now.modLog ? 'active' : 'setup',
        todo: 'No channel picked yet',
        chip: now.modLog ? 'Active' : 'Needs setup',
        panel: 'modlog',
      },
      {
        group: 'Moderation and tools',
        emoji: '⚠️',
        label: 'Warnings',
        tile: 'warnings',
        about:
          'Warn members by private message and keep a record · /warn, /warnings, /clearwarnings' +
          (now.warnLimit ? ' · automatic ' + now.warnAction + ' at ' + now.warnLimit : ''),
        state: 'active',
        chip: current.warned.length ? current.warned.length + ' warned' : 'Active',
        panel: 'warnings',
      },
      {
        group: 'Music and voice',
        emoji: '💿',
        label: 'Playlists',
        tile: 'playlists',
        about: 'Queues members saved to play again · /music playlist',
        state: current.playlists.length ? 'active' : 'idle',
        chip: current.playlists.length ? current.playlists.length + ' saved' : 'None yet',
        panel: 'playlists',
      },
    ];
    // the pages for messages, community tools and server tools: what is set up, at a glance
    const tools = current.tools;
    const count = (list, one, many) => (list && list.length ? list.length + ' ' + (list.length === 1 ? one : many) : null);
    const page = (group, label, tile, panelName, about, chip) =>
      extras.push({ group, emoji: '🧩', label, tile, about, panel: panelName, state: chip ? 'active' : 'idle', chip: chip || 'Not set up' });
    page('Messages', 'Rules', 'rulespost', 'rulespost', 'Your rules as cards, with an Accept button that gives a role · /rules', now.rulesPost ? 'Written' : null);
    page('Messages', 'Announcements', 'announcepost', 'announcepost', 'Longer announcements with sections and pictures · /announce', now.announcePost ? 'Draft saved' : null);
    page('Messages', 'Custom messages', 'custom', 'custom', 'Cards in any channel that you can change later · /message', tools && count(tools.messages, 'message', 'messages'));
    page('Messages', 'Timed and sticky', 'timed', 'timed', 'Messages posted later, on repeat, or kept at the bottom of a channel · /server schedule, /server sticky', tools && count([...tools.schedules, ...tools.stickies], 'message', 'messages'));
    page('Messages', 'Tags', 'tags', 'tags', "Your server's saved answers · /tag", tools && count(tools.tags, 'tag', 'tags'));
    page('Community', 'Giveaways', 'giveaways', 'giveaways', 'Members enter with a button, winners are drawn at random · /giveaway', tools && count(tools.giveaways.filter((entry) => !entry.ended), 'running', 'running'));
    page('Community', 'Tickets', 'tickets', 'tickets', 'A button that opens a private thread with your staff · /tickets', tools && tools.tickets ? 'On' : null);
    page('Community', 'Alerts', 'alerts', 'alerts', 'YouTube uploads, Twitch streams and Steam news in your channel · /server alerts', tools && count(tools.alerts, 'alert', 'alerts'));
    page('Community', 'Ideas and birthdays', 'community', 'community', 'Suggestions members vote on, and birthday wishes · /suggest, /birthday', tools && (tools.suggestChannel || tools.birthdayChannel) ? 'Active' : null);
    page('Community', 'Forms and invites', 'forms', 'forms', 'Application forms for your team, and who invited whom · /server form, /server countinvites', tools && ((tools.forms || []).length || tools.invites) ? 'Active' : null);
    page('Moderation and tools', 'Reports and raids', 'safety', 'safety', 'Members report messages, and a warning when many people join at once · /server reports, /server raid', tools && (tools.reports || tools.raid) ? 'On' : null);
    page('Moderation and tools', 'Filters and counters', 'servertools', 'servertools', "Discord's message filters, counter channels and a Verify button · /server automod", tools && count(tools.counters, 'counter', 'counters'));
    for (const group of GROUPS) {
      const members = (group.ids || [...byId.keys()].filter((id) => !used.has(id)))
        .map((id) => byId.get(id))
        .filter(Boolean);
      const more = extras.filter((entry) => entry.group === group.title);
      if (!members.length && !more.length) continue;
      box.append(make('h2', 'group-title', group.title));
      const grid = make('div', 'modules');
      for (const feature of members) {
        used.add(feature.id);
        const enabled = !now.featuresOff.includes(feature.id);
        if (enabled) on++;
        // some modules do nothing until they are given a channel or a role
        const needsSetup =
          enabled &&
          ((feature.id === 'welcome' && !now.welcomeChannel) ||
            (feature.id === 'goodbye' &&
              (now.goodbyeChannel === 'off' || (!now.goodbyeChannel && !now.welcomeChannel))) ||
            (feature.id === 'autorole' && !now.autorole) ||
            (feature.id === 'voice' && !now.voiceHub));

        const card = make('div', 'module' + (enabled ? '' : ' off'));
        const top = make('div', 'module-top');
        top.append(
          tileIcon(feature.id, feature.emoji || '🧩'),
          make(
            'span',
            'chip' + (!enabled ? ' off' : needsSetup ? ' setup' : ''),
            !enabled ? 'Off' : needsSetup ? 'Needs setup' : 'Active',
          ),
        );
        const actions = make('div', 'module-actions');
        const toggle = make('label', 'switch');
        const input = make('input');
        input.type = 'checkbox';
        input.checked = enabled;
        input.dataset.feature = feature.id;
        input.setAttribute('aria-label', feature.label + ' on or off');
        toggle.append(input, make('i'), make('span', '', enabled ? 'On' : 'Off'));
        actions.append(toggle);
        if (SETTINGS_OF[feature.id]) {
          const open = make('button', needsSetup ? 'setup' : 'ghost', needsSetup ? 'Set up' : 'Settings');
          open.type = 'button';
          open.addEventListener('click', () => showPanel(SETTINGS_OF[feature.id]));
          actions.append(open);
        }
        card.append(top, make('h3', '', feature.label), make('p', '', feature.about || ''));
        if (needsSetup) card.append(make('p', 'todo', TODO_OF[feature.id] || 'Not set up yet'));
        card.append(actions);
        grid.append(card);
      }
      for (const extra of extras.filter((entry) => entry.group === group.title)) grid.append(extraCard(extra));
      box.append(grid);
    }
    $('server-summary').textContent = on + ' of ' + current.features.length + ' modules are on in this server.';
  }

  /** The round picture of a server, or its first letter when it has none. */
  function serverFace(entry, className) {
    if (safePicture(entry.icon)) {
      const img = make('img', className);
      img.alt = '';
      img.src = animated(entry.icon);
      return img;
    }
    return make(
      'span',
      className + ' letter',
      String(entry.name || '?')
        .trim()
        .slice(0, 1)
        .toUpperCase() || '?',
    );
  }

  /** The button that shows which server is open, and the list behind it. */
  function drawSwitcher(shown) {
    const button = $('switch');
    button.replaceChildren(
      serverFace(shown, 'face'),
      make('span', 'switch-name', shown.name),
      make('span', 'chev', '▾'),
    );
    const menu = $('switch-menu');
    menu.replaceChildren();
    for (const entry of servers.length ? servers : [shown]) {
      const item = make('button', 'switch-item' + (entry.id === shown.id ? ' on' : ''));
      item.type = 'button';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(entry.id === shown.id));
      const text = make('span', 'switch-text');
      text.append(make('b', '', entry.name), make('small', '', entry.role || ''));
      item.append(serverFace(entry, 'face'), text, make('span', 'tick', entry.id === shown.id ? '✓' : ''));
      item.addEventListener('click', () => {
        openMenu(false);
        if (current && entry.id === current.id) return;
        if (unsavedBlocks()) return;
        showSettings(entry.id);
      });
      menu.append(item);
    }
  }

  function openMenu(open) {
    $('switch-menu').hidden = !open;
    $('switch').setAttribute('aria-expanded', String(open));
    if (open) {
      const on = $('switch-menu').querySelector('.on');
      if (on) on.focus();
    }
  }

  async function showSettings(id) {
    notice('');
    const mine = ++opening;
    const known = seen.get(id);
    if (known) {
      // opened before: show it at once, and look for news behind it
      render(known);
    } else if (current) {
      // coming from another server: show which one is on its way while the rest loads
      const entry = servers.find((server) => server.id === id);
      if (entry) {
        drawSwitcher(entry);
        $('server-name').textContent = entry.name;
        setImage($('hero-icon'), entry.icon);
      }
      $('form').classList.add('loading');
      $('savebar').hidden = true;
    }
    let data;
    try {
      data = await api('/api/guild/' + encodeURIComponent(id));
    } catch (error) {
      if (mine !== opening) return;
      $('form').classList.remove('loading');
      if (error.message !== 'logged-out') notice(error.message, 'bad');
      // back to the server that is really open
      if (!known && current) {
        const back = servers.find((server) => server.id === current.id);
        if (back) {
          drawSwitcher(back);
          $('server-name').textContent = back.name;
          setImage($('hero-icon'), back.icon);
        }
      }
      return;
    }
    // the visitor was logged out, or clicked something else, while this was on its way
    if (!token() || mine !== opening) return;
    seen.set(id, data);
    if (known) {
      // nothing new, or the visitor has already started changing things: leave the page alone
      if (JSON.stringify(known) === JSON.stringify(data)) return;
      if (current && current.id === id && current.loaded && Object.keys(changes()).length) return;
    }
    render(data);
  }

  /** Puts one server's settings on the page. */
  function render(data) {
    $('form').classList.remove('loading');
    $('savebar').classList.remove('nudge');
    const { guild } = data;
    const settings = guild.settings || {};
    $('modules').replaceChildren(); // the switches of the server shown before
    current = {
      id: guild.id,
      features: data.features || [],
      off: Array.isArray(settings.featuresOff) ? settings.featuresOff : [],
      // voice rooms: the controls the bot knows, which are off, and the roles that keep them
      controls: Array.isArray(data.voiceControls) ? data.voiceControls : [],
      voiceOff: new Set(Array.isArray(settings.voiceDisabled) ? settings.voiceDisabled : []),
      voiceRoles: {},
      roles: guild.roles,
      // mod log: the kinds of entries the bot knows, and which are off
      name: guild.name,
      // the roles new members get: the first one and any more
      autoroles: [settings.autorole, ...(Array.isArray(settings.autoroleExtra) ? settings.autoroleExtra : [])]
        .filter(Boolean)
        .map(String),
      modEvents: Array.isArray(data.modEvents) ? data.modEvents : [],
      modOff: new Set(Array.isArray(settings.modLogOff) ? settings.modLogOff : []),
      // button roles: a copy of the panels to work on, and how many there may be
      panels: (Array.isArray(settings.rolePanels) ? settings.rolePanels : []).map((entry) => ({
        id: String(entry.id),
        channel: String(entry.channel),
        title: String(entry.title || ''),
        text: String(entry.text || ''),
        roles: Array.isArray(entry.roles) ? entry.roles.map(String) : [],
        single: entry.single === true,
        style: entry.style === 'menu' ? 'menu' : 'buttons',
        banner: typeof entry.banner === 'string' ? entry.banner : '',
      })),
      limits: data.panelLimits && data.panelLimits.panels ? data.panelLimits : null,
      // playlists, and what was asked for them: { "<name in lower case>": "<new name>" | null (delete) }
      playlists: Array.isArray(guild.playlists) ? guild.playlists : [],
      // members with warnings, and the ones whose warnings were removed here (until saved)
      warned: Array.isArray(guild.warnings) ? guild.warnings : [],
        warnedHidden: guild.warningsHidden === true,
      cleared: new Set(Array.isArray(settings.warnClear) ? settings.warnClear.map(String) : []),
      edits: {
        ...(settings.playlistEdits && typeof settings.playlistEdits === 'object' ? settings.playlistEdits : {}),
      },
    };
    current.textChannels = guild.channels
      .filter((channel) => TEXT.includes(channel.type))
      .map((channel) => ({
        id: channel.id,
        label: '# ' + channel.name,
        group: typeof channel.category === 'string' && channel.category ? channel.category.toUpperCase() : '',
        // false: the bot cannot see the channel or send messages there (unknown until the bot says)
        post: channel.post !== false,
        name: String(channel.name || ''),
        news: channel.type === 5, // one of Discord's own announcement channels
        open: channel.open !== false, // everyone in the server can read it
      }));
    const keptRoles = settings.voiceRoles && typeof settings.voiceRoles === 'object' ? settings.voiceRoles : {};
    for (const control of current.controls)
      if (Array.isArray(keptRoles[control.id])) current.voiceRoles[control.id] = [...keptRoles[control.id]];

    $('server-name').textContent = guild.name;
    setImage($('hero-icon'), guild.icon);
    drawSwitcher(servers.find((server) => server.id === guild.id) || guild);

    const channels = (types, mark) =>
      guild.channels
        .filter((channel) => types.includes(channel.type))
        .map((channel) => ({
          id: channel.id,
          label: mark + ' ' + channel.name,
          group: typeof channel.category === 'string' && channel.category ? channel.category.toUpperCase() : '',
        }));
    const roles = (needAssignable) =>
      guild.roles.map((role) => ({
        id: role.id,
        label: '@' + role.name + (needAssignable && !role.assignable ? ' (above my role)' : ''),
        disabled: needAssignable && !role.assignable,
      }));
    const PRIVATE = 'A private channel (kept as it is)';

    fill(
      $('welcomeChannel'),
      [['', 'Not set: no welcome cards']],
      channels(TEXT, '#'),
      settings.welcomeChannel,
      PRIVATE,
    );
    fill(
      $('goodbyeChannel'),
      [
        ['', 'The same channel as the welcome cards'],
        ['off', 'Off: no goodbye cards'],
      ],
      channels(TEXT, '#'),
      settings.goodbyeChannel,
      PRIVATE,
    );
    fill($('musicChannel'), [['', 'Any voice channel']], channels(VOICE, '🔊'), settings.musicChannel, PRIVATE);
    drawAutoroles();
    // the "insert" menus under the welcome and goodbye texts
    current.channelNames = new Map(guild.channels.map((channel) => [channel.id, channel.name]));
    current.roleNames = new Map(guild.roles.map((role) => [role.id, role.name]));
    current.commands = Array.isArray(data.commands) ? data.commands : [];
    drawInsertMenus();
    fill($('djRole'), [['', 'None']], roles(false), settings.djRole, 'A role that no longer exists');
    $('welcomeText').value = settings.welcomeText || '';
    $('boostText').value = settings.boostText || '';
    // how the cards are dressed
    const hidden = Array.isArray(settings.cardHide) ? settings.cardHide : [];
    if (pictures.guild !== guild.id) {
      dropPictures();
      pictures.guild = guild.id;
    }
    for (const kind of CARD_KINDS) {
      const saved = typeof settings[kind + 'Image'] === 'string' ? settings[kind + 'Image'] : null;
      $(kind + 'Title').value = settings[kind + 'Title'] || '';
      $(kind + 'Banner').value = hidden.includes(kind + ':banner') ? 'none' : saved ? 'own' : 'member';
      $(kind + 'Avatar').checked = !hidden.includes(kind + ':avatar');
      $(kind + 'Info').checked = !hidden.includes(kind + ':info');
      $(kind + 'File').value = '';
      // the picture the server has now: fetched once, to show it in the preview
      if (!saved) pictures[kind] = null;
      else if (!pictures[kind] || pictures[kind].token !== saved) {
        pictures[kind] = { token: saved, url: null };
        loadPicture(guild.id, kind, saved);
      }
      showUpload(kind);
    }
    fill($('boostChannel'), [['', 'Off: no boost cards']], channels(TEXT, '#'), settings.boostChannel, PRIVATE);
    $('goodbyeText').value = settings.goodbyeText || '';
    fill(
      $('voiceHub'),
      [
        ['', 'Off: no join-to-create rooms'],
        ['new', '➕ Create a new channel for me'],
      ],
      channels([2], '🔊'),
      settings.voiceHub,
      'A private channel (kept as it is)',
    );
    // where a new hub can go: no category, or any category that has a channel this person can see
    const places = new Map();
    for (const channel of guild.channels)
      if (typeof channel.category === 'string' && channel.category && !places.has(channel.category))
        places.set(channel.category, channel.id);
    $('voiceHubWhere').replaceChildren(
      option('top', 'No category (top of the channel list)'),
      ...[...places].map(([name, id]) => option(id, '📁 ' + name.toUpperCase())),
    );
    current.hub = settings.voiceHub || null;
    if (settings.voiceHubCreate) {
      // asked for and not made yet
      $('voiceHub').value = 'new';
      $('voiceHubWhere').value = String(settings.voiceHubCreate);
    }
    $('voiceHubNew').hidden = $('voiceHub').value !== 'new';
    $('voiceName').value = settings.voiceName || '';
    $('voiceName').placeholder = data.voiceName || "{name}'s Room";
    $('voiceBlocked').value = (Array.isArray(settings.voiceBlocked) ? settings.voiceBlocked : []).join(', ');
    $('levels').checked = settings.levels === true;
    // more about levels: the level-up text, the speed, quiet channels, reward roles and the card's look
    $('levelText').value = settings.levelText || '';
    $('levelRate').value = String([0.5, 1, 1.5, 2, 3].includes(settings.levelRate) ? settings.levelRate : 1);
    $('levelReplace').checked = settings.levelReplace === true;
    $('levelColorOn').checked = /^#[0-9a-f]{6}$/i.test(String(settings.levelColor));
    $('levelColor').value = $('levelColorOn').checked ? settings.levelColor.toLowerCase() : '#5865f2';
    $('levelColor').disabled = !$('levelColorOn').checked;
    current.rewards = (Array.isArray(settings.levelRoles) ? settings.levelRoles : []).map((entry) => ({
      level: Number(entry.level) || 1,
      role: String(entry.role),
    }));
    current.quiet = (Array.isArray(settings.levelNoXp) ? settings.levelNoXp : []).map(String);

    drawRewards();
    drawQuiet();
    drawLevelCard();
    // the random lines the bot uses when a server wrote no text of its own; one of each is shown
    const lines = data.cardTexts && typeof data.cardTexts === 'object' ? data.cardTexts : {};
    current.cardTexts = {
      welcome: Array.isArray(lines.welcome) ? lines.welcome.map(String) : [],
      goodbye: Array.isArray(lines.goodbye) ? lines.goodbye.map(String) : [],
    };
    if (!current.sample) current.sample = {};
    for (const kind of ['welcome', 'goodbye']) if (!current.sample[kind]) shuffle(kind);
    fill(
      $('levelChannel'),
      [
        ['', 'In the channel where the member is chatting'],
        ['off', 'Off: no level-up messages'],
      ],
      channels(TEXT, '#'),
      settings.levelChannel,
      PRIVATE,
    );
    fill(
      $('warnLimit'),
      [['', 'Nothing happens automatically']],
      [2, 3, 4, 5, 6, 7, 8, 9, 10].map((count) => ({ id: String(count), label: count + ' warnings' })),
      settings.warnLimit ? String(settings.warnLimit) : '',
      '',
    );
    $('warnAction').value = ['timeout', 'kick', 'ban'].includes(settings.warnAction) ? settings.warnAction : 'timeout';
    $('warnTimeout').value = String(
      [10, 60, 360, 1440, 10080].includes(settings.warnTimeout) ? settings.warnTimeout : 60,
    );
    drawWarned();
    fill($('modLog'), [['', 'Off: nothing is logged']], channels(TEXT, '#'), settings.modLog, PRIVATE);
    drawEvents();
    drawPanels();
    const keptTarget = lastTarget && lastTarget.id === guild.id ? lastTarget.target : null;
    current.posts = { rules: postState(settings.rulesPost), announce: postState(settings.announcePost) };
    // the channel is picked for you where its name says what it is for; you still press the button
    const guessed = { rules: guessChannel('rules'), announce: guessChannel('announce') };
    current.postTarget = keptTarget || {
      rules: { channel: guessed.rules, ping: 'none', guessed: Boolean(guessed.rules) },
      announce: { channel: guessed.announce, ping: 'none', guessed: Boolean(guessed.announce) },
    };
    lastTarget = { id: guild.id, target: current.postTarget };
    current.postSend = null;
    current.postResult = guild.postResult || null;
    for (const kind of POST_KINDS) drawPost(kind);
    current.tools = guild.tools || null;
    if (!keptTarget) customDraft = newCustom(); // another server: nothing carries over
    if (!keptTarget) for (const page of TOOL_PAGES) $('status-' + page).hidden = true;
    drawTools(!keptTarget);
    drawPlaylists();
    drawPreviews();
    drawControls();
    $('voice-note').textContent = current.controls.length
      ? 'Switch a control off to take it away from room owners. Roles you add to a switched-off control keep it. Members with Manage Channels can always do all of it.'
      : 'The room controls show up here once the bot has been restarted with its latest update.';
    $('djOnly').checked = Boolean(settings.djOnly);
    $('autoplay').checked = Boolean(settings.autoplay);

    current.loaded = read();
    drawModules();
    setStatus(data.waiting ? 'Earlier changes are still waiting for the bot.' : '');
    $('savebar').hidden = !data.waiting;
    $('save').disabled = true;
    $('discard').hidden = true;
    showPanel(panel);
    show('settings');
  }

  // What the "insert" menus can put into a text. Formatting wraps the selected words, or adds
  // an example to replace: [before, after, example].
  const INSERT_WORDS = [
    ['{user}', 'mention the member'],
    ['{name}', 'their name, without a mention'],
    ['{server}', 'the name of the server'],
    ['{count}', 'how many members the server has'],
    ['{boosts}', 'how many boosts the server has'],
  ];
  const INSERT_FORMATS = {
    bold: ['Bold', '**', '**', 'bold text'],
    italic: ['Italic', '*', '*', 'italic text'],
    underline: ['Underlined', '__', '__', 'underlined text'],
    strike: ['Crossed out', '~~', '~~', 'crossed out'],
    code: ['Code', '`', '`', 'code'],
    heading: ['Heading (start of a line)', '## ', '', 'Heading'],
    small: ['Small grey text (start of a line)', '-# ', '', 'small text'],
    quote: ['Quote (start of a line)', '> ', '', 'quote'],
    line: ['New line', '\n', '', ''],
  };

  /** Fills the "insert" menus: placeholders, formatting, channels, roles and commands. */
  function drawInsertMenus() {
    if (!current) return;
    for (const menu of $('form').querySelectorAll('select[data-insert]')) {
      menu.replaceChildren(option('', '+ Insert…'));
      const group = (label, entries) => {
        if (!entries.length) return;
        const box = document.createElement('optgroup');
        box.label = label;
        for (const [value, text] of entries) box.append(option(value, text));
        menu.append(box);
      };
      group(
        'MEMBER AND SERVER',
        INSERT_WORDS.map(([word, about]) => ['p:' + word, word + '  ·  ' + about]),
      );
      group(
        'FORMATTING',
        Object.entries(INSERT_FORMATS).map(([id, [label]]) => ['f:' + id, label]),
      );
      group(
        'CHANNELS',
        current.textChannels.map((channel) => ['c:' + channel.id, channel.label]),
      );
      group(
        'ROLES (shown, nobody is pinged)',
        current.roles.map((role) => ['r:' + role.id, '@' + role.name]),
      );
      group(
        'COMMANDS (clickable)',
        current.commands
          .filter((command) => /^[\w-]{1,32}$/.test(String(command.name)) && /^\d{5,25}$/.test(String(command.id)))
          .map((command) => ['k:' + command.name + ':' + command.id, '/' + command.name]),
      );
    }
  }

  /** Puts what was picked from an "insert" menu into its text box, where the cursor is. */
  function insertInto(box, picked) {
    const kind = picked.slice(0, 2);
    const rest = picked.slice(2);
    const start = box.selectionStart ?? box.value.length;
    const end = box.selectionEnd ?? start;
    const selected = box.value.slice(start, end);
    let text = '';
    let select = null; // [from, to] inside the inserted text, to type over the example
    if (kind === 'p:' && INSERT_WORDS.some(([word]) => word === rest)) text = rest;
    else if (kind === 'c:' && /^\d{5,25}$/.test(rest)) text = '<#' + rest + '>';
    else if (kind === 'r:' && /^\d{5,25}$/.test(rest)) text = '<@&' + rest + '>';
    else if (kind === 'k:' && /^[\w-]{1,32}:\d{5,25}$/.test(rest)) text = '</' + rest + '>';
    else if (kind === 'f:' && INSERT_FORMATS[rest]) {
      const [, before, after, example] = INSERT_FORMATS[rest];
      // headings, small text and quotes only work at the start of a line
      const lineStart = after === '' && before !== '\n' && start > 0 && box.value[start - 1] !== '\n' ? '\n' : '';
      const middle = selected || example;
      text = lineStart + before + middle + after;
      if (!selected && example)
        select = [lineStart.length + before.length, lineStart.length + before.length + example.length];
    }
    if (!text || box.value.length - selected.length + text.length > box.maxLength) return;
    box.value = box.value.slice(0, start) + text + box.value.slice(end);
    box.focus();
    box.selectionStart = start + (select ? select[0] : text.length);
    box.selectionEnd = start + (select ? select[1] : text.length);
    touched({ target: box });
  }

  /** The roles new members get. */
  function drawAutoroles() {
    const box = $('autoroles');
    if (!current) return box.replaceChildren();
    box.replaceChildren(
      rolePicker(
        current.autoroles,
        (role) => role.assignable && current.autoroles.length < 5,
        (next) => {
          current.autoroles = next;
          drawAutoroles();
          touched();
        },
        (role, ok) => (ok ? '' : role.assignable ? 'the limit is 5' : "above MarkBot's role"),
      ),
    );
  }

  /**
   * A welcome or goodbye text the way Discord would show it, built from plain text nodes:
   * **bold**, new lines, and the placeholders filled in with the visitor as the example member.
   */
  function richText(template) {
    const box = make('div', 'dbody');
    const filled = String(template)
      .replace(/\\n/g, '\n')
      .replace(/\{(name|username)\}/gi, me.name)
      .replace(/\{server\}/gi, current ? current.name : 'your server')
      .replace(/\{(count|members)\}/gi, '1,234')
      .replace(/\{boosts\}/gi, '7');
    for (const rawLine of filled.split('\n')) {
      // what a line starts with: a heading, small grey text or a quote
      const prefix = /^(#{1,3} |-# |> )/.exec(rawLine);
      const lineText = prefix ? rawLine.slice(prefix[0].length) : rawLine;
      const line = make(
        'p',
        prefix ? (prefix[0].startsWith('#') ? 'dh' : prefix[0] === '> ' ? 'dquote' : 'dsmall') : '',
      );
      for (const part of lineText.split(
        /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`|\{user\}|<#\d{5,25}>|<@&\d{5,25}>|<\/[\w -]{1,60}:\d{5,25}>)/i,
      )) {
        if (!part) continue;
        const wrapped = (mark, tag) =>
          part.length > mark.length * 2 && part.startsWith(mark) && part.endsWith(mark)
            ? make(tag, '', part.slice(mark.length, -mark.length))
            : null;
        const role = /^<@&(\d{5,25})>$/.exec(part);
        const command = /^<\/([\w -]{1,60}):\d{5,25}>$/.exec(part);
        const styled =
          (role &&
            make(
              'span',
              'mention',
              '@' + ((current && current.roleNames && current.roleNames.get(role[1])) || 'unknown-role'),
            )) ||
          (command && make('span', 'mention', '/' + command[1])) ||
          (part.startsWith('__') && wrapped('__', 'u')) ||
          (part.startsWith('~~') && wrapped('~~', 's')) ||
          (part.startsWith('`') && wrapped('`', 'code')) ||
          (!part.startsWith('**') && part.startsWith('*') && wrapped('*', 'i'));
        if (styled) {
          line.append(styled);
          continue;
        }
        // a channel link: shown by its name, like Discord does
        const linked = /^<#(\d{5,25})>$/.exec(part);
        if (linked) {
          const name = current && current.channelNames ? current.channelNames.get(linked[1]) : null;
          line.append(make('span', 'mention', '#' + (name || 'unknown-channel')));
          continue;
        }
        if (/^\{user\}$/i.test(part)) line.append(make('span', 'mention', '@' + me.name));
        else if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
          line.append(make('b', '', part.slice(2, -2)));
        else line.append(part);
      }
      if (!line.childNodes.length) line.append('\u00a0');
      box.append(line);
    }
    return box;
  }

  /** One card as the bot posts it. `lines` are the small lines under the title. */
  function previewCard(colour, title, lines, body, kind, fixedTitle) {
    const card = make('div', 'dcard' + (colour ? ' ' + colour : ''));
    const head = make('div', 'dhead');
    const text = make('div');
    // the server's own title, with its placeholders filled in like the bot does
    const own = fixedTitle
      ? ''
      : $(kind + 'Title')
          .value.replace(/\s+/g, ' ')
          .trim();
    text.append(
      make(
        'h4',
        '',
        own
          ? own
              .replace(/\{user\}/gi, '@' + me.name)
              .replace(/\{(name|username)\}/gi, me.name)
              .replace(/\{server\}/gi, current.name)
              .replace(/\{(count|members)\}/gi, '1,234')
              .replace(/\{boosts\}/gi, '7')
          : title,
      ),
    );
    if ($(kind + 'Info').checked) for (const entry of lines) text.append(richText(entry).firstChild);
    head.append(text);
    if ($(kind + 'Avatar').checked) head.append(serverFace({ icon: me.avatar, name: me.name }, 'face'));
    // across the top: the server's own picture, the member's profile banner (if they have one), or nothing
    const mode = $(kind + 'Banner').value;
    const mine = mode === 'own' && pictures[kind] && pictures[kind].url;
    const source = mine || (mode === 'none' || !nitro || !safePicture(me.banner) ? null : animated(me.banner));
    if (source) {
      const banner = make('img', 'dbanner');
      banner.alt = '';
      banner.addEventListener('error', () => banner.remove()); // no picture: a card without a banner
      banner.src = source;
      card.append(banner);
    }
    card.append(head, make('hr'), body, make('small', '', 'MarkBot 2.0 · ' + new Date().getFullYear()));
    return card;
  }

  /** The previews on the welcome and goodbye tabs, from what the text boxes hold right now. */
  function drawPreviews() {
    if (!current) return;
    const server = current.name;
    $('welcome-preview').replaceChildren(
      previewCard(
        '',
        '👋 Welcome, ' + me.name + '!',
        [
          '{user} · **' + me.name + '**',
          '🎉 Member **#1,234** of **' + server + '**',
          '📨 Invited by {user} (invite abc123)',
        ],
        richText(ownUnder((current.sample || {}).welcome, $('welcomeText').value.trim())),
        'welcome',
      ),
    );
    $('boost-preview').replaceChildren(
      previewCard(
        'boost',
        '💎 ' + me.name + ' boosted the server!',
        ['{user} · **' + me.name + '**', '🚀 **' + server + '** now has **7** boosts · level **2**'],
        richText($('boostText').value.trim() || $('boostText').placeholder),
        'boost',
      ),
    );
    const kinds = {
      left: ['red', '👋 Goodbye, ' + me.name, ownUnder((current.sample || {}).goodbye, $('goodbyeText').value.trim())],
      kicked: [
        'orange',
        '👢 ' + me.name + ' was kicked',
        '{user} was **kicked** from the server.\n🛡️ By: @Moderator\n📝 Reason: Spamming in the chat',
      ],
      banned: [
        'darkred',
        '🔨 ' + me.name + ' was banned',
        '{user} was **banned** from the server.\n🛡️ By: @Moderator\n📝 Reason: Breaking the rules',
      ],
    };
    const [colour, title, body] = kinds[goodbyeKind] || kinds.left;
    $('goodbye-preview').replaceChildren(
      previewCard(
        colour,
        title,
        ['**' + me.name + '**', '👥 **1,233** members left in **' + server + '**'],
        richText(body),
        'goodbye',
        goodbyeKind !== 'left', // kicks and bans keep their own title, like their own text
      ),
    );
    // "another random line" shows the next of the lines the bot has
    for (const button of document.querySelectorAll('button[data-shuffle]'))
      button.hidden =
        (button.dataset.shuffle === 'goodbye' && goodbyeKind !== 'left') ||
        !(current.cardTexts && current.cardTexts[button.dataset.shuffle].length);
    for (const button of document.querySelectorAll('.seg.nitro button'))
      button.classList.toggle('on', (button.dataset.nitro === 'yes') === nitro);
    // "Press F to pay respects": the bot adds the F under the card itself
    if (goodbyeKind === 'left' && /Press F to pay respects/.test((current.sample || {}).goodbye || '')) {
      const chip = make('div', 'reaction');
      chip.append(make('b', '', 'F'), make('span', '', '1'));
      chip.title = 'MarkBot adds this reaction for members to press';
      $('goodbye-preview').append(chip);
    }
    for (const button of $('goodbye-kind').querySelectorAll('button'))
      button.classList.toggle('on', button.dataset.kind === goodbyeKind);
    const detailsOff = read().featuresOff.includes('departures');
    $('goodbye-preview-note').textContent =
      goodbyeKind === 'left'
        ? 'The member count and names are examples, with you as the member. The first line is a random one, and your own text goes under it when someone leaves by themselves. On the "Press F to pay respects" line MarkBot adds an F reaction for members to press.'
        : detailsOff
          ? 'The "Kick and ban details" module is off in this server, so kicked and banned members get the normal goodbye card instead.'
          : 'Kicks and bans get this fixed text instead of yours. MarkBot needs the View Audit Log permission to tell them apart from leaving; switch it off with the "Kick and ban details" module.';
  }

  /** Shows or hides a card's upload box, and says what picture it has. */
  function showUpload(kind) {
    const own = $(kind + 'Banner').value === 'own';
    $(kind + 'Upload').hidden = !own;
    if (!own) return;
    $(kind + 'FileNote').textContent =
      (pictures[kind] ? 'This card has its own picture. Choose another file to replace it. ' : 'Choose a picture. ') +
      'PNG, JPEG, GIF (animated ones work) or WebP, up to 8 MB. A wide picture (about 3 to 1) fits best. It is kept at the dashboard service, and Discord shows it from there on each card.';
  }

  /** Asks the service for a card's picture, or (with a file) sends it one. Returns the raw answer. */
  async function picture(path, file) {
    const login = token();
    if (!login) {
      logout();
      throw new Error('logged-out');
    }
    let response;
    try {
      response = await fetch(API + path, {
        method: file ? 'POST' : 'GET',
        headers: file
          ? { Authorization: 'Bearer ' + login, 'Content-Type': file.type }
          : { Authorization: 'Bearer ' + login },
        body: file || undefined,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new Error('I could not reach the dashboard service. Check your connection and try again.');
    }
    if (response.status === 401) {
      logout('Your Discord login ran out. Log in again.');
      throw new Error('logged-out');
    }
    return response;
  }

  /** Fetches a server's own picture for a card, to show it in the preview. */
  async function loadPicture(guildId, kind, token) {
    try {
      const response = await picture('/api/guild/' + encodeURIComponent(guildId) + '/image/' + kind);
      const type = String(response.headers.get('Content-Type') || '').split(';')[0];
      if (!response.ok || !/^image\/(png|jpeg|gif|webp)$/.test(type)) return;
      const blob = await response.blob();
      if (!pictures[kind] || pictures[kind].token !== token) return; // replaced in the meantime
      pictures[kind].url = URL.createObjectURL(new Blob([blob], { type }));
      drawPreviews();
    } catch {
      // the preview goes without it
    }
  }

  /** A picture was chosen for a card: it is uploaded straight away, and used once the form is saved. */
  async function choosePicture(kind) {
    const input = $(kind + 'File');
    const file = input.files && input.files[0];
    if (!file || !current) return;
    const guildId = current.id;
    const note = (text) => ($(kind + 'FileNote').textContent = text);
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
      input.value = '';
      return note('That file is not a PNG, JPEG, GIF or WebP picture.');
    }
    if (file.size > MAX_IMAGE) {
      input.value = '';
      return note('That picture is ' + (file.size / 1048576).toFixed(1) + ' MB. It can be up to 8 MB.');
    }
    note('Uploading…');
    try {
      const response = await picture('/api/guild/' + encodeURIComponent(guildId) + '/image/' + kind, file);
      const answer = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(typeof answer.error === 'string' ? answer.error : 'The upload did not work. Try again.');
      if (!current || current.id !== guildId) return;
      if (pictures[kind] && pictures[kind].url) URL.revokeObjectURL(pictures[kind].url);
      pictures[kind] = { token: String(answer.token), url: URL.createObjectURL(file) };
      showUpload(kind);
      note('Uploaded. Press "Save changes" to use it on the card.');
      touched();
    } catch (error) {
      input.value = '';
      if (error.message !== 'logged-out') note(error.message);
    }
  }

  /** A row with a picture, a title, a line of text and a switch. */
  function switchRow(item, on, labels, onChange) {
    const row = make('div', 'control');
    const text = make('div');
    text.append(make('h3', '', item.label), make('p', '', item.about || ''));
    const toggle = make('label', 'switch');
    const input = make('input');
    input.type = 'checkbox';
    input.checked = on;
    input.setAttribute('aria-label', item.label);
    input.addEventListener('change', () => onChange(input.checked));
    toggle.append(input, make('i'), make('span', '', on ? labels[0] : labels[1]));
    row.append(make('div', 'module-icon', item.emoji || '•'), text, toggle);
    return row;
  }

  /** The mod log's switches: one per kind of entry. */
  function drawEvents() {
    const box = $('mod-events');
    box.replaceChildren();
    if (!current) return;
    $('mod-note').textContent = current.modEvents.length
      ? ''
      : 'The list shows up here once the bot has been restarted with its latest update.';
    for (const event of current.modEvents) {
      box.append(
        switchRow(event, !current.modOff.has(event.id), ['Logged', 'Off'], (on) => {
          if (on) current.modOff.delete(event.id);
          else current.modOff.add(event.id);
          drawEvents();
        }),
      );
    }
  }

  /**
   * The level card as the bot draws it (utils/rankcard.js in the bot), with you as the member and
   * example numbers. Drawn again whenever the colour changes.
   */
  let levelFace = null; // your avatar, once it has loaded: { src, image }
  function drawLevelCard() {
    const canvas = $('level-preview');
    const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    if (!ctx || !current) return;
    const W = 934;
    const H = 282;
    const FONT = '"Segoe UI", "Segoe UI Emoji", "Yu Gothic UI", "Malgun Gothic", Arial, sans-serif';
    const lighter = (hex) =>
      '#' +
      [1, 3, 5]
        .map((at) => {
          const value = parseInt(hex.slice(at, at + 2), 16);
          return Math.round(value + (255 - value) * 0.45)
            .toString(16)
            .padStart(2, '0');
        })
        .join('');
    const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(',');
    const own =
      $('levelColorOn').checked && /^#[0-9a-f]{6}$/i.test($('levelColor').value) ? $('levelColor').value : null;
    const first = own || '#5865f2';
    const second = own ? lighter(own) : '#eb459e';
    const card = { name: me.name, server: current.name, rank: 3, level: 12, into: 420, need: 1420, total: 15230 };
    const box = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };
    const glow = (x, y, radius, colour) => {
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, colour);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, W, H);
    };
    const fit = (text, weight, size, min, maxWidth) => {
      let px = size;
      ctx.font = weight + ' ' + px + 'px ' + FONT;
      while (px > min && ctx.measureText(text).width > maxWidth) {
        px -= 2;
        ctx.font = weight + ' ' + px + 'px ' + FONT;
      }
      let shown = text;
      while (shown.length > 1 && ctx.measureText(shown).width > maxWidth) shown = shown.slice(0, -2) + '…';
      return shown;
    };

    ctx.save();
    ctx.clearRect(0, 0, W, H);
    box(0, 0, W, H, 28);
    ctx.clip();
    ctx.fillStyle = '#14151f';
    ctx.fillRect(0, 0, W, H);
    glow(W - 90, -20, 420, 'rgba(' + rgb(first) + ',0.55)');
    glow(60, H + 40, 360, 'rgba(' + rgb(second) + ',0.35)');
    box(18, 18, W - 36, H - 36, 20);
    ctx.fillStyle = 'rgba(12,13,20,0.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // avatar in a ring
    const cx = 141;
    const cy = H / 2;
    const radius = 84;
    const ring = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    ring.addColorStop(0, first);
    ring.addColorStop(1, second);
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 7, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#232638';
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    if (levelFace && levelFace.image && levelFace.src === me.avatar) {
      ctx.drawImage(levelFace.image, cx - radius, cy - radius, radius * 2, radius * 2);
    } else {
      ctx.fillStyle = '#fff';
      ctx.font = '800 84px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((card.name || '?').trim().slice(0, 1).toUpperCase(), cx, cy + 4);
    }
    ctx.restore();

    const left = 262;
    const right = W - 52;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'right';
    const levelText = String(card.level);
    ctx.font = '800 62px ' + FONT;
    const levelWidth = ctx.measureText(levelText).width;
    const accent = ctx.createLinearGradient(right - levelWidth, 0, right, 0);
    accent.addColorStop(0, own ? lighter(own) : '#8ea1ff');
    accent.addColorStop(1, own ? lighter(lighter(own)) : '#eb459e');
    ctx.fillStyle = accent;
    ctx.fillText(levelText, right, 104);
    ctx.font = '700 24px ' + FONT;
    ctx.fillStyle = '#b9c0ff';
    ctx.fillText('LEVEL', right - levelWidth - 12, 104);
    const levelBlock = levelWidth + 12 + ctx.measureText('LEVEL').width;
    const rankText = '#' + card.rank;
    ctx.font = '800 62px ' + FONT;
    const rankWidth = ctx.measureText(rankText).width;
    const rankRight = right - levelBlock - 34;
    ctx.fillStyle = '#fff';
    ctx.fillText(rankText, rankRight, 104);
    ctx.font = '700 24px ' + FONT;
    ctx.fillStyle = '#9aa0b8';
    ctx.fillText('RANK', rankRight - rankWidth - 12, 104);
    const headRight = rankRight - rankWidth - 12 - ctx.measureText('RANK').width - 24;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#9aa0b8';
    ctx.fillText(fit(String(card.server).toUpperCase(), 700, 20, 16, Math.max(120, headRight - left)), left, 78);
    ctx.fillStyle = '#fff';
    ctx.fillText(fit(card.name || 'Member', 800, 44, 26, right - left - 250), left, 164);

    ctx.textAlign = 'right';
    ctx.font = '600 24px ' + FONT;
    const needText = ' / ' + card.need.toLocaleString('en-US') + ' XP';
    ctx.fillStyle = '#9aa0b8';
    ctx.fillText(needText, right, 164);
    ctx.fillStyle = '#fff';
    ctx.fillText(String(card.into), right - ctx.measureText(needText).width, 164);

    const barY = 186;
    const barH = 34;
    const barW = right - left;
    box(left, barY, barW, barH, barH / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    const fraction = card.into / card.need;
    const bar = ctx.createLinearGradient(left, 0, left + barW, 0);
    bar.addColorStop(0, first);
    bar.addColorStop(1, second);
    box(left, barY, Math.max(barH, barW * fraction), barH, barH / 2);
    ctx.fillStyle = bar;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.font = '500 19px ' + FONT;
    ctx.fillStyle = '#9aa0b8';
    ctx.fillText(card.total.toLocaleString('en-US') + ' XP in total', left, 250);
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(fraction * 100) + '% to level ' + (card.level + 1), right, 250);
    ctx.restore();

    // your avatar is fetched once, and the card drawn again when it has arrived
    if (safePicture(me.avatar) && (!levelFace || levelFace.src !== me.avatar)) {
      const face = { src: me.avatar, image: null };
      levelFace = face;
      const picture = new Image();
      picture.addEventListener('load', () => {
        face.image = picture;
        drawLevelCard();
      });
      picture.src = me.avatar;
    }
  }

  /** A random line with the server's own text under it, like the bot builds the card. */
  const ownUnder = (line, own) => (line && own ? line + '\n\n' + own : line || own || '');

  /** Picks another of the bot's random lines for a preview. */
  function shuffle(kind) {
    const list = (current.cardTexts && current.cardTexts[kind]) || [];
    const others = list.filter((line) => line !== current.sample[kind]);
    current.sample[kind] = others.length ? others[Math.floor(Math.random() * others.length)] : list[0] || '';
  }

  /** The reward roles on the Levels tab: a level and a role each. */
  function drawRewards() {
    const box = $('levelRoles');
    box.replaceChildren();
    if (!current.rewards.length) box.append(make('p', 'small', 'No reward roles yet.'));
    current.rewards.forEach((entry, index) => {
      const row = make('div', 'reward');
      const level = make('input');
      level.type = 'number';
      level.min = '1';
      level.max = '500';
      level.value = String(entry.level);
      level.setAttribute('aria-label', 'Level of reward ' + (index + 1));
      level.addEventListener('input', () => (entry.level = Math.round(Number(level.value)) || 0));
      const role = make('select');
      role.setAttribute('aria-label', 'Role of reward ' + (index + 1));
      role.append(option('', 'Choose a role'));
      let listed = false;
      for (const item of current.roles) {
        if (!item.assignable && item.id !== entry.role) continue; // above MarkBot's own role
        const fine = item.assignable && item.self;
        role.append(
          option(item.id, '@' + item.name + (fine ? '' : ' (has moderation permissions, or is above MarkBot)'), {
            disabled: !fine && item.id !== entry.role,
          }),
        );
        if (item.id === entry.role) listed = true;
      }
      if (entry.role && !listed) role.append(option(entry.role, 'A role that no longer exists'));
      role.value = entry.role;
      role.addEventListener('change', () => (entry.role = role.value));
      const remove = make('button', 'danger', 'Remove');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        current.rewards.splice(index, 1);
        drawRewards();
        touched();
      });
      row.append(make('span', '', 'At level'), level, make('span', '', 'give'), role, remove);
      box.append(row);
    });
    $('add-reward').hidden = current.rewards.length >= 20;
  }

  /** The channels without XP: pills, with a menu to add another. */
  function drawQuiet() {
    const box = make('div', 'pills');
    const nameOf = new Map(current.textChannels.map((channel) => [channel.id, channel.label]));
    for (const id of current.quiet) {
      const pill = make('span', 'pill', nameOf.get(id) || 'A channel that is private or gone');
      const remove = make('button', '', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove this channel');
      remove.addEventListener('click', () => {
        current.quiet = current.quiet.filter((entry) => entry !== id);
        drawQuiet();
        touched();
      });
      pill.append(remove);
      box.append(pill);
    }
    if (current.quiet.length < 25) {
      const add = make('select');
      add.setAttribute('aria-label', 'Add a channel without XP');
      fill(
        add,
        [['', '+ Add a channel']],
        current.textChannels.filter((channel) => !current.quiet.includes(channel.id)),
        '',
        '',
      );
      add.addEventListener('change', (event) => {
        event.stopPropagation(); // handled here: the form's own listener would read it too early
        if (add.value) current.quiet.push(add.value);
        drawQuiet();
        touched();
      });
      box.append(add);
    }
    $('levelNoXp').replaceChildren(box);
  }

  /** Pills for the roles picked, with a menu to add another. */
  function rolePicker(picked, allowed, onChange, note = (role, ok) => (ok ? '' : 'not allowed')) {
    const box = make('div', 'pills');
    const nameOf = new Map(current.roles.map((role) => [role.id, role.name]));
    for (const id of picked) {
      const pill = make('span', 'pill', '@' + (nameOf.get(id) || 'a role that no longer exists'));
      const remove = make('button', '', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove this role');
      remove.addEventListener('click', () => onChange(picked.filter((entry) => entry !== id)));
      pill.append(remove);
      box.append(pill);
    }
    const add = make('select');
    add.setAttribute('aria-label', 'Add a role');
    add.append(option('', '+ Add a role'));
    for (const role of current.roles) {
      if (picked.includes(role.id)) continue;
      if (!role.assignable) continue; // above MarkBot's own role: it could never give it, so it is not listed
      const ok = allowed(role);
      add.append(
        option(role.id, '@' + role.name + (note(role, ok) ? ' (' + note(role, ok) + ')' : ''), { disabled: !ok }),
      );
    }
    add.addEventListener('change', (event) => {
      event.stopPropagation(); // handled here: the form's own listener would read it too early
      if (add.value) onChange([...picked, add.value]);
    });
    box.append(add);
    return box;
  }

  // said wherever a banner picture can be set
  const BANNER_HINT =
    'Best size: 1200 × 400 pixels (3 to 1). Discord shows a banner across the full width of the card, so a wide picture fits best; a tall one makes the card very long.';

  /** The button-role panels: a card each, with its channel, title, text and roles. */
  function drawPanels() {
    const box = $('panels');
    box.replaceChildren();
    if (!current) return;
    const ready = current.roles.some((role) => typeof role.self === 'boolean');
    const most = current.limits ? current.limits.panels : 10;
    const mostRoles = current.limits ? current.limits.roles : 20;
    $('roles-note').textContent = !ready
      ? 'Button roles can be set up here once the bot has been restarted with its latest update.'
      : "Roles above MarkBot's own role, and roles with admin, moderation or management permissions, cannot go on a button: anyone can press one. Roles above MarkBot's role are not listed at all; the list says why any other role is greyed out. MarkBot needs the Manage Roles permission, and so do you.";
    $('add-panel').hidden = !ready || current.panels.length >= most;

    current.panels.forEach((entry, index) => {
      const card = make('div', 'card fields panel-card');
      const head = make('div', 'panel-head');
      const remove = make('button', 'danger', 'Delete panel');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        current.panels.splice(index, 1);
        drawPanels();
        touched();
      });
      head.append(make('h3', '', 'Panel ' + (index + 1)), remove);

      const channelLabel = make('label', '', 'Posted in');
      const channel = make('select');
      channel.setAttribute('aria-label', 'Channel for panel ' + (index + 1));
      fill(
        channel,
        [],
        current.textChannels.map((item) =>
          item.post ? item : { ...item, label: item.label + ' (MarkBot cannot post here)', disabled: true },
        ),
        entry.channel,
        'A channel that is private or gone',
      );
      channel.addEventListener('change', () => (entry.channel = channel.value));
      const channelNote = make(
        'p',
        'small',
        'Greyed-out channels are ones MarkBot cannot see or send messages in. Give its role View Channel and Send Messages there, and the channel can be picked a few seconds later.',
      );
      channelNote.hidden = current.textChannels.every((item) => item.post);

      const titleLabel = make('label', '', 'Heading');
      const title = make('input');
      title.type = 'text';
      title.maxLength = 80;
      title.value = entry.title;
      title.placeholder = 'Pick your roles';
      title.setAttribute('aria-label', 'Heading of panel ' + (index + 1));
      title.addEventListener('input', () => (entry.title = title.value));

      const textLabel = make('label', '', 'Text under the heading');
      textLabel.append(make('span', 'hint', 'optional'));
      const text = make('textarea');
      text.rows = 2;
      text.maxLength = 1000;
      text.value = entry.text;
      text.setAttribute('aria-label', 'Text of panel ' + (index + 1));
      text.addEventListener('input', () => (entry.text = text.value));

      const rolesLabel = make('label', '', 'Roles');
      rolesLabel.append(make('span', 'hint', 'one button each, up to ' + mostRoles));
      const roles = rolePicker(
        entry.roles,
        (role) => role.self === true && entry.roles.length < mostRoles,
        (next) => {
          entry.roles = next;
          drawPanels();
          touched();
        },
        // say why a role cannot be picked, and warn about one that can ping everyone
        (role, ok) =>
          ok
            ? role.pings
              ? 'can ping @everyone'
              : ''
            : !role.assignable
              ? "above MarkBot's role"
              : role.self === false
                ? 'has admin or moderation permissions'
                : 'the panel is full',
      );
      // buttons, or one drop-down menu
      const styleLabel = make('label', '', 'Shown as');
      const style = make('select');
      style.setAttribute('aria-label', 'Buttons or a menu for panel ' + (index + 1));
      style.append(option('buttons', 'Buttons, one per role'), option('menu', 'A drop-down menu'));
      style.value = entry.style;
      style.addEventListener('change', () => {
        entry.style = style.value;
        drawPreview();
      });

      // pick one: holding one of the panel's roles at a time
      const single = make('label', 'switch');
      const singleInput = make('input');
      singleInput.type = 'checkbox';
      singleInput.checked = entry.single;
      singleInput.addEventListener('change', () => {
        entry.single = singleInput.checked;
        drawPreview();
      });
      single.append(singleInput, make('i'), make('span', '', 'Members can hold only one of these roles at a time'));
      const singleNote = make(
        'p',
        'small',
        'Picking another role then swaps it for the one they had. To keep the swap clean, a member has to wait 5 seconds between two changes; only they see that message.',
      );

      const bannerLabel = make('label', '', 'Banner picture');
      bannerLabel.append(make('span', 'hint', 'optional: a link to a picture, shown above the heading'));
      const banner = make('input');
      banner.type = 'text';
      banner.maxLength = 400;
      banner.value = entry.banner;
      banner.placeholder = 'https://…';
      banner.autocomplete = 'off';
      banner.setAttribute('aria-label', 'Banner picture link of panel ' + (index + 1));
      banner.addEventListener('input', () => {
        entry.banner = banner.value;
        drawPreview();
      });
      const bannerNote = make('p', 'small', BANNER_HINT);

      // how the panel will look in Discord
      const previewTitle = make('h3', 'preview-title', 'Preview');
      const preview = make('div', 'dcard panel-preview');
      const drawPreview = () => {
        preview.replaceChildren();
        const link = entry.banner.trim();
        if (link) {
          const ok = /^https:\/\/[^\s]+\.[^\s]+$/.test(link);
          preview.append(
            make('div', 'dbanner placeholder' + (ok ? '' : ' bad'), ok ? 'Your banner picture goes here' : 'That link has to start with https://'),
          );
        }
        preview.append(make('h4', '', entry.title.replace(/\s+/g, ' ').trim() || 'Pick your roles'));
        if (entry.text.trim()) preview.append(richText(entry.text.trim()));
        const row = make('div', 'dbuttons');
        for (const id of entry.roles) {
          const role = current.roles.find((item) => item.id === id);
          row.append(make('span', 'dbutton', role ? role.name : 'A role that is gone'));
        }
        if (!entry.roles.length) row.append(make('span', 'dbutton empty', 'Add a role to get a button'));
        if (entry.style === 'menu' && entry.roles.length) {
          // the menu closed, as members first see it
          row.replaceChildren(make('span', 'dselect', (entry.single ? 'Pick a role' : 'Pick your roles') + '  ▾'));
        }
        preview.append(
          row,
          make(
            'small',
            '',
            entry.style === 'menu'
              ? entry.single
                ? 'Pick one from the menu. Pick nothing to remove it.'
                : 'Pick your roles from the menu. Untick one to remove it.'
              : entry.single
                ? 'Pick one: choosing another swaps it. Press yours again to remove it.'
                : 'Press a button to get the role. Press it again to remove it.',
          ),
        );
      };
      title.addEventListener('input', drawPreview);
      text.addEventListener('input', drawPreview);
      drawPreview();

      card.append(
        head,
        channelLabel,
        channel,
        channelNote,
        titleLabel,
        title,
        textLabel,
        text,
        rolesLabel,
        roles,
        styleLabel,
        style,
        single,
        singleNote,
        bannerLabel,
        banner,
        bannerNote,
        previewTitle,
        preview,
      );
      box.append(card);
    });
  }

  /** The members with warnings, each with their newest reasons and a button to remove them. */
  function drawWarned() {
    const box = $('warned');
    box.replaceChildren();
    if (!current) return;
    // the timeout length only matters for timeouts, and the step only when there is a limit
    const limit = $('warnLimit').value;
    $('warnAction').disabled = !limit;
    $('warnTimeout').disabled = !limit || $('warnAction').value !== 'timeout';
    $('warnings-note').textContent = current.warned.length
      ? 'The 50 members warned most recently, with their newest reasons. Removing warnings takes the Moderate Members permission.'
      : current.warnedHidden
        ? 'You need the Moderate Members permission in Discord to see who was warned.'
        : 'Nobody has warnings in this server.';
    for (const entry of current.warned) {
      const id = String(entry.id);
      const gone = current.cleared.has(id);
      const row = make('div', 'warn-row' + (gone ? ' gone' : ''));
      const title = make('h3', '', entry.name ? '@' + entry.name : 'User ' + id);
      title.append(
        make(
          'small',
          '',
          entry.count + ' warning' + (entry.count === 1 ? '' : 's') + (entry.name ? ' · ID ' + id : ''),
        ),
      );
      const reasons = make('ul');
      for (const item of Array.isArray(entry.latest) ? entry.latest : []) {
        const when = item.at ? new Date(item.at).toLocaleDateString() : '';
        reasons.append(make('li', '', String(item.reason || '') + (when ? ' · ' + when : '')));
      }
      if (gone) reasons.replaceChildren(make('li', '', 'Will be removed when you save'));
      const button = make('button', gone ? 'ghost' : 'danger', gone ? 'Keep' : 'Remove all');
      button.type = 'button';
      button.addEventListener('click', () => {
        if (gone) current.cleared.delete(id);
        else current.cleared.add(id);
        drawWarned();
        touched();
      });
      row.append(make('div', 'module-icon', String(entry.count)), title, button, reasons);
      box.append(row);
    }
  }

  /** The saved playlists: a name to change and a button to delete. */
  function drawPlaylists() {
    const box = $('playlists');
    box.replaceChildren();
    if (!current) return;
    $('playlists-note').textContent = current.playlists.length
      ? ''
      : 'No playlists are saved in this server yet. Members save one with /music playlist action:save while music is playing.';
    for (const list of current.playlists) {
      const key = String(list.name).toLowerCase();
      const gone = current.edits[key] === null;
      const row = make('div', 'list-row' + (gone ? ' gone' : ''));
      const name = make('input');
      name.type = 'text';
      name.maxLength = 40;
      name.value = typeof current.edits[key] === 'string' ? current.edits[key] : list.name;
      name.disabled = gone;
      name.setAttribute('aria-label', 'Name of the playlist ' + list.name);
      name.addEventListener('input', () => {
        const next = name.value.replace(/\s+/g, ' ').trim();
        if (next && next !== list.name) current.edits[key] = next;
        else delete current.edits[key];
      });
      const when = list.savedAt ? new Date(list.savedAt).toLocaleDateString() : '';
      const about = make(
        'small',
        '',
        (gone ? 'Will be deleted when you save · ' : '') +
          list.songs +
          ' song' +
          (list.songs === 1 ? '' : 's') +
          (when ? ' · saved ' + when : ''),
      );
      const button = make('button', gone ? 'ghost' : 'danger', gone ? 'Keep' : 'Delete');
      button.type = 'button';
      button.addEventListener('click', () => {
        if (gone) delete current.edits[key];
        else current.edits[key] = null;
        drawPlaylists();
        touched();
      });
      row.append(tileIcon('playlists', '💿'), name, button, about);
      box.append(row);
    }
  }

  /** The roles that keep a room control, without empty lists and in a fixed order. */
  function voiceRolesNow() {
    const out = {};
    if (!current) return out;
    for (const control of current.controls) {
      const list = (current.voiceRoles[control.id] || []).slice().sort();
      if (list.length) out[control.id] = list;
    }
    return out;
  }

  /** Draws the list of room controls: a switch each, and for a switched-off one the roles that keep it. */
  function drawControls() {
    const box = $('voice-controls');
    box.replaceChildren();
    if (!current) return;
    const nameOf = new Map(current.roles.map((role) => [role.id, role.name]));
    for (const control of current.controls) {
      const on = !current.voiceOff.has(control.id);
      const row = make('div', 'control');
      const text = make('div');
      text.append(make('h3', '', control.label), make('p', '', control.about || ''));
      const toggle = make('label', 'switch');
      const input = make('input');
      input.type = 'checkbox';
      input.checked = on;
      input.setAttribute('aria-label', control.label + ' for every room owner');
      input.addEventListener('change', () => {
        if (input.checked) current.voiceOff.delete(control.id);
        else current.voiceOff.add(control.id);
        drawControls();
      });
      toggle.append(input, make('i'), make('span', '', on ? 'Everyone' : 'Off'));
      row.append(make('div', 'module-icon', control.emoji || '🎛️'), text, toggle);

      if (!on) {
        const roles = make('div', 'roles');
        const list = current.voiceRoles[control.id] || [];
        roles.append(make('span', '', list.length ? 'Only these roles:' : 'Nobody. Roles that keep it:'));
        for (const id of list) {
          const pill = make('span', 'pill', '@' + (nameOf.get(id) || 'a role that no longer exists'));
          const remove = make('button', '', '×');
          remove.type = 'button';
          remove.setAttribute('aria-label', 'Remove this role');
          remove.addEventListener('click', () => {
            current.voiceRoles[control.id] = list.filter((entry) => entry !== id);
            drawControls();
            touched();
          });
          pill.append(remove);
          roles.append(pill);
        }
        if (list.length < 20) {
          const add = make('select');
          add.setAttribute('aria-label', 'Add a role that keeps ' + control.label);
          add.append(option('', '+ Add a role'));
          for (const role of current.roles) if (!list.includes(role.id)) add.append(option(role.id, '@' + role.name));
          add.addEventListener('change', (event) => {
            event.stopPropagation(); // handled here: the form's own listener would read it too early
            if (add.value) current.voiceRoles[control.id] = [...list, add.value];
            drawControls();
            touched();
          });
          roles.append(add);
        }
        row.append(roles);
      }
      box.append(row);
    }
  }

  /** The form as it stands, in the shape the service expects. */
  function read() {
    const pick = (id) => $(id).value || null;
    // the module switches, once they are drawn; before that, what was loaded
    const switches = [...$('modules').querySelectorAll('input[data-feature]')];
    return {
      welcomeChannel: pick('welcomeChannel'),
      goodbyeChannel: pick('goodbyeChannel'),
      musicChannel: pick('musicChannel'),
      autorole: current && current.autoroles.length ? current.autoroles[0] : null,
      autoroleExtra: current ? current.autoroles.slice(1) : [],
      djRole: pick('djRole'),
      welcomeText: $('welcomeText').value.trim() || null,
      boostChannel: pick('boostChannel'),
      boostText: $('boostText').value.trim() || null,
      welcomeTitle: $('welcomeTitle').value.replace(/\s+/g, ' ').trim() || null,
      goodbyeTitle: $('goodbyeTitle').value.replace(/\s+/g, ' ').trim() || null,
      boostTitle: $('boostTitle').value.replace(/\s+/g, ' ').trim() || null,
      // the parts of the cards that are switched off, like "welcome:avatar"
      cardHide: CARD_KINDS.flatMap((kind) =>
        CARD_PARTS.filter((part) =>
          part === 'banner'
            ? $(kind + 'Banner').value === 'none'
            : !$(kind + (part === 'avatar' ? 'Avatar' : 'Info')).checked,
        ).map((part) => kind + ':' + part),
      ),
      // a card's own picture: the one uploaded, while "your own picture" is chosen
      welcomeImage: $('welcomeBanner').value === 'own' && pictures.welcome ? pictures.welcome.token : null,
      goodbyeImage: $('goodbyeBanner').value === 'own' && pictures.goodbye ? pictures.goodbye.token : null,
      boostImage: $('boostBanner').value === 'own' && pictures.boost ? pictures.boost.token : null,
      goodbyeText: $('goodbyeText').value.trim() || null,
      djOnly: $('djOnly').checked,
      autoplay: $('autoplay').checked,
      // "create a new channel": the hub stays what it is until the bot has made the new one
      voiceHub: $('voiceHub').value === 'new' ? (current ? current.hub : null) : pick('voiceHub'),
      voiceHubCreate: $('voiceHub').value === 'new' ? $('voiceHubWhere').value || 'top' : null,
      voiceName: $('voiceName').value.replace(/\s+/g, ' ').trim() || null,
      voiceBlocked: [
        ...new Set(
          $('voiceBlocked')
            .value.split(',')
            .map((word) => word.toLowerCase().trim().slice(0, 40))
            .filter(Boolean),
        ),
      ].slice(0, 50),
      voiceDisabled: current
        ? current.controls.map((control) => control.id).filter((id) => current.voiceOff.has(id))
        : [],
      voiceRoles: voiceRolesNow(),
      levels: $('levels').checked,
      levelChannel: pick('levelChannel'),
      levelText: $('levelText').value.replace(/\s+/g, ' ').trim() || null,
      levelRate: Number($('levelRate').value) || 1,
      levelReplace: $('levelReplace').checked,
      levelNoXp: current && current.quiet ? [...current.quiet] : [],
      // rows that are not filled in yet are left out
      levelRoles:
        current && current.rewards
          ? current.rewards
              .filter((entry) => entry.role && entry.level >= 1 && entry.level <= 500)
              .map((entry) => ({ level: entry.level, role: entry.role }))
              .sort((a, b) => a.level - b.level)
          : [],
      levelColor: $('levelColorOn').checked ? $('levelColor').value.toLowerCase() : null,
      warnLimit: Number($('warnLimit').value) || null,
      warnAction: $('warnAction').value,
      warnTimeout: Number($('warnTimeout').value),
      warnClear: current ? [...current.cleared] : [],
      modLog: pick('modLog'),
      modLogOff: current ? current.modEvents.map((event) => event.id).filter((id) => current.modOff.has(id)) : [],
      rolePanels: current
        ? current.panels.map((entry) => ({
            id: entry.id,
            channel: entry.channel,
            title: entry.title.replace(/\s+/g, ' ').trim(),
            text: entry.text.trim(),
            roles: [...entry.roles],
            single: entry.single === true,
            style: entry.style === 'menu' ? 'menu' : 'buttons',
            banner: entry.banner.trim(),
          }))
        : [],
      playlistEdits: current ? { ...current.edits } : {},
      rulesPost: postValue('rules'),
      announcePost: postValue('announce'),
      postSend: current && current.postSend ? current.postSend : null,
      featuresOff: switches.length
        ? switches.filter((input) => !input.checked).map((input) => input.dataset.feature)
        : [...(current ? current.off : [])],
    };
  }

  /** Only what differs from what was loaded is sent. */
  function changes() {
    const now = read();
    const changed = {};
    for (const key of Object.keys(now)) {
      const before = current.loaded[key];
      const same =
        key === 'rolePanels' || key === 'levelRoles'
          ? JSON.stringify(now[key]) === JSON.stringify(before)
          : Array.isArray(now[key])
            ? JSON.stringify([...now[key]].sort()) === JSON.stringify([...before].sort())
            : JSON.stringify(now[key]) === JSON.stringify(before);
      if (!same) changed[key] = now[key];
    }
    return changed;
  }

  function setStatus(text, kind) {
    const status = $('status');
    status.textContent = text || '';
    status.className = kind || '';
  }

  const typing = (element) =>
    element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && element.type === 'text');

  /** Called whenever something on the form changes. */
  function touched(event) {
    if (!current || !current.loaded) return;
    $('savebar').classList.remove('nudge');
    const dirty = Object.keys(changes()).length > 0;
    $('save').disabled = !dirty;
    $('discard').hidden = !dirty;
    $('savebar').hidden = !dirty;
    if (dirty) setStatus('You have unsaved changes.');
    // the cards show what the form holds: redraw them, except while someone is typing a text
    if (!event || !typing(event.target)) {
      drawModules();
      drawWarned();
    }
    drawPreviews();
  }

  async function save(event) {
    event.preventDefault();
    if (!current) return;
    const changed = changes();
    if (!Object.keys(changed).length) return;
    for (const kind of POST_KINDS) {
      const wrong = changed[kind + 'Post'] ? postProblem(kind) : '';
      if (wrong) {
        if (current.postSend) current.postSend = null;
        setStatus((kind === 'rules' ? 'Rules: ' : 'Announcement: ') + wrong, 'bad');
        return;
      }
    }
    const posting = changed.postSend || null;
    current.postSend = null; // asked once: it is not sent again with the next save
    $('save').disabled = true;
    $('discard').hidden = true;
    setStatus('Saving…');
    const id = current.id;
    try {
      await api('/api/guild/' + encodeURIComponent(id), { changes: changed });
    } catch (error) {
      if (error.message !== 'logged-out') setStatus(error.message, 'bad');
      $('save').disabled = false;
      $('discard').hidden = false;
      return;
    }
    seen.delete(id); // what was remembered about this server is out of date now
    current.loaded = read();
    current.off = current.loaded.featuresOff;
    setStatus('Saved. Waiting for the bot to apply it…');

    // the bot picks changes up every few seconds: look often at first, then less, for about a minute
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt < 12 ? 1000 : 3000));
      if (!current || current.id !== id) return; // the visitor moved on
      try {
        const data = await api('/api/guild/' + encodeURIComponent(id));
        if (!data.waiting) {
          seen.set(id, data);
          // the bot checks everything again and leaves out what it cannot do: compare what was
          // asked for the role panels with what the server has now
          const panelKey = (list) =>
            JSON.stringify(
              (list || []).map(({ channel, title, text, roles, single, banner, style }) => {
                let link = banner || '';
                try {
                  if (link) link = new URL(link).href; // as the service writes it
                } catch {
                  // not a link: compared as typed
                }
                return [channel, title, text, roles, single === true, link, style === 'menu'];
              }),
            );
          const refused =
            changed.rolePanels !== undefined &&
            panelKey(changed.rolePanels) !== panelKey((data.guild.settings || {}).rolePanels);
          if (!Object.keys(changes()).length) {
            render(data);
            $('savebar').hidden = false;
          }
          if (posting) {
            // the bot says how the post went
            const result = data.guild.postResult;
            const fresh = result && result.what === posting.what && (!current.postResult || result.at !== current.postResult.at);
            if (current) current.postResult = result || null;
            setStatus(fresh ? result.text : 'Saved. MarkBot has not said whether it posted; look in the channel.', fresh && result.ok ? 'good' : 'bad');
            return;
          }
          if (refused) {
            setStatus(
              'Saved, but MarkBot could not apply a change to a role panel. It needs View Channel and Send Messages in the chosen channel, and Manage Roles. The page shows what is in Discord now.',
              'bad',
            );
            return;
          }
          setStatus('Saved and applied ✓', 'good');
          setTimeout(() => {
            if (current && current.id === id && $('save').disabled) $('savebar').hidden = true;
          }, 4000);
          return;
        }
      } catch {
        return;
      }
    }
    setStatus('Saved. The bot seems to be offline right now; it will apply this when it is back.');
  }

  // ---- rules and announcements ------------------------------------------------------------------
  // A post: a banner, sections (heading, text, pictures) and pictures for the end. The page keeps
  // picture links as text, one per line; the bot gets them as lists.

  const POST_KINDS = ['rules', 'announce'];
  const POST_MOST = { sections: 8, title: 100, text: 3500, images: 4, extra: 6, total: 8000 };
  const linesOf = (text) =>
    String(text || '')
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean);

  // What rules and announcement channels are usually called, in many languages and in short forms.
  // Long words also match as the start of a name ("announcements-2"); short ones only as a whole word.
  const CHANNEL_WORDS = {
    rules: [
      'rules', 'rule', 'guidelines', 'regeln', 'regles', 'reglement', 'reglas', 'normas', 'regras', 'regole', 'regolamento',
      'regels', 'zasady', 'regulamin', 'pravidla', 'pravila', 'правила', 'kurallar', 'kanones', 'κανονες', 'κανονισμοι', 'regler',
      'saannot', 'szabalyok', 'reguli', 'قوانين', 'חוקים', '规则', '規則', 'ルール', '규칙',
    ],
    announce: [
      'announcements', 'announcement', 'announce', 'annc', 'ann', 'news', 'updates', 'update', 'ankundigungen', 'ankuendigungen',
      'neuigkeiten', 'annonces', 'annonce', 'actualites', 'anuncios', 'anuncio', 'noticias', 'novedades', 'novidades', 'annunci',
      'novita', 'aankondigingen', 'nieuws', 'ogloszenia', 'oznameni', 'объявления', 'новости', 'анонсы', 'duyurular', 'duyuru',
      'anakoinoseis', 'ανακοινωσεις', 'ανακοινωση', 'νεα', 'meddelanden', 'nyheter', 'ilmoitukset', 'bejelentesek', 'anunturi',
      'إعلانات', 'הודעות', '公告', 'お知らせ', '공지',
    ],
  };

  /** The channel that is most likely the server's rules or announcements channel, or '' when none looks like it. */
  function guessChannel(kind) {
    if (!current) return '';
    const words = CHANNEL_WORDS[kind];
    // without accents and emoji, in lower case: "📢・Ankündigungen" becomes "ankundigungen"
    const plain = (text) =>
      String(text)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    let best = null;
    let bestScore = 0;
    for (const channel of current.textChannels) {
      if (!channel.post) continue;
      const name = plain(channel.name);
      const tokens = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      let score = 0;
      for (const word of words) {
        if (tokens.includes(word)) score = Math.max(score, 3);
        else if (word.length >= 5 && tokens.some((token) => token.startsWith(word))) score = Math.max(score, 2);
        else if (/[^\u0000-\u024f]/.test(word) && name.includes(word)) score = Math.max(score, 2); // scripts without spaces
      }
      // Discord's own announcement channels count for announcements even under another name
      // a channel called just that beats one that only has the word in it ("rules" before "staff-rules")
      if (score && tokens.length === 1) score += 0.5;
      if (kind === 'announce' && channel.news) score += 1;
      if (score > bestScore) {
        best = channel;
        bestScore = score;
      }
    }
    return best ? best.id : '';
  }

  /** A saved post as the page edits it. */
  function postState(saved) {
    const from = saved && typeof saved === 'object' ? saved : {};
    const sections = (Array.isArray(from.sections) ? from.sections : []).map((part) => ({
      title: String(part.title || ''),
      text: String(part.text || ''),
      images: (Array.isArray(part.images) ? part.images : []).join('\n'),
    }));
    return {
      banner: typeof from.banner === 'string' ? from.banner : '',
      sections: sections.length ? sections : [{ title: '', text: '', images: '' }],
      extra: (Array.isArray(from.extra) ? from.extra : []).join('\n'),
      imagesAt: from.imagesAt === 'bottom' ? 'bottom' : 'under',
      layout: from.layout === 'split' ? 'split' : 'one',
      notify: typeof from.notify === 'string' ? from.notify : '',
      unrole: typeof from.unrole === 'string' ? from.unrole : '',
      undo: from.undo === true,
    };
  }

  /** What is saved for a post: the same shape the service and the bot store, or null when it is empty. */
  function postValue(kind) {
    if (!current || !current.posts) return null;
    const post = current.posts[kind];
    const sections = post.sections
      .map((part) => ({
        title: part.title.replace(/\s+/g, ' ').trim(),
        text: part.text.trim(),
        images: linesOf(part.images),
      }))
      .filter((part) => part.title || part.text || part.images.length);
    const extra = linesOf(post.extra);
    if (!sections.length) return null;
    return {
      banner: post.banner.trim(),
      sections,
      extra,
      imagesAt: post.imagesAt,
      layout: post.layout,
      notify: post.notify,
      unrole: post.notify && post.unrole !== post.notify ? post.unrole : '',
      undo: Boolean(post.notify) && post.undo === true,
    };
  }

  /** Why a post cannot be saved as it is, or '' when it can. */
  function postProblem(kind) {
    const post = current.posts[kind];
    const link = (value) => /^https:\/\/[^\s]+\.[^\s]+$/.test(value);
    if (post.banner.trim() && !link(post.banner.trim())) return 'The banner has to be a link that starts with https://';
    let total = 0;
    for (const [index, part] of post.sections.entries()) {
      const images = linesOf(part.images);
      total += part.title.trim().length + part.text.trim().length;
      if (part.text.trim().length > POST_MOST.text)
        return 'Section ' + (index + 1) + ' is too long: up to ' + POST_MOST.text + ' characters each. Split it in two.';
      if (images.length > POST_MOST.images) return 'Section ' + (index + 1) + ' can have up to ' + POST_MOST.images + ' pictures.';
      if (images.some((value) => !link(value))) return 'Every picture in section ' + (index + 1) + ' has to be a link that starts with https://';
    }
    const extra = linesOf(post.extra);
    if (extra.length > POST_MOST.extra) return 'Up to ' + POST_MOST.extra + ' pictures at the end.';
    if (extra.some((value) => !link(value))) return 'Every picture at the end has to be a link that starts with https://';
    if (total > POST_MOST.total) return 'That is ' + total + ' characters; a post can have up to ' + POST_MOST.total + '.';
    return '';
  }

  /** The editor and the preview of the rules or the announcement. */
  function drawPost(kind) {
    const box = $('post-' + kind);
    box.replaceChildren();
    if (!current || !current.posts) return;
    const post = current.posts[kind];
    const target = current.postTarget[kind];
    const main = make('div', 'split-main');
    const side = make('aside', 'split-side');
    const split = make('div', 'split');
    split.append(main, side);

    const field = (label, hint) => {
      const element = make('label', '', label);
      if (hint) element.append(make('span', 'hint', hint));
      return element;
    };
    const input = (value, most, placeholder, name, onInput) => {
      const element = make('input');
      element.type = 'text';
      element.maxLength = most;
      element.value = value;
      element.placeholder = placeholder;
      element.autocomplete = 'off';
      element.setAttribute('aria-label', name);
      element.addEventListener('input', () => onInput(element.value));
      return element;
    };
    const fold = (title, open, classes) => {
      const element = make('details', classes || 'more');
      element.open = open;
      element.append(make('summary', '', title));
      return element;
    };
    const area = (value, rows, most, placeholder, name, onInput) => {
      const element = make('textarea');
      element.rows = rows;
      element.maxLength = most;
      element.value = value;
      element.placeholder = placeholder;
      element.setAttribute('aria-label', name);
      element.addEventListener('input', () => onInput(element.value));
      return element;
    };

    // ---- the sections
    post.sections.forEach((part, index) => {
      const card = make('div', 'card fields panel-card');
      const head = make('div', 'panel-head');
      const tools = make('div', 'pills');
      const tool = (label, name, run, off) => {
        const button = make('button', label === 'Delete' ? 'danger' : 'ghost', label);
        button.type = 'button';
        button.disabled = off;
        button.setAttribute('aria-label', name + ' section ' + (index + 1));
        button.addEventListener('click', () => {
          run();
          drawPost(kind);
          touched();
        });
        return button;
      };
      tools.append(
        tool('↑', 'Move up', () => post.sections.splice(index - 1, 0, post.sections.splice(index, 1)[0]), index === 0),
        tool(
          '↓',
          'Move down',
          () => post.sections.splice(index + 1, 0, post.sections.splice(index, 1)[0]),
          index === post.sections.length - 1,
        ),
        tool('Delete', 'Delete', () => post.sections.splice(index, 1), post.sections.length === 1),
      );
      head.append(make('h3', '', 'Section ' + (index + 1)), tools);
      const count = make('p', 'small');
      const counted = () => (count.textContent = part.text.trim().length + ' of ' + POST_MOST.text + ' characters');
      counted();
      card.append(
        head,
        field('Heading', 'optional'),
        input(part.title, POST_MOST.title, kind === 'rules' ? 'General rules' : 'What is new', 'Heading of section ' + (index + 1), (value) => {
          part.title = value;
          drawPreview();
        }),
        field('Text', 'Discord formatting works: **bold**, *italic*, lists with - or 1.'),
        area(part.text, 6, POST_MOST.text, kind === 'rules' ? '1. Be kind to each other.\n2. No spam.' : 'Write the news here.', 'Text of section ' + (index + 1), (value) => {
          part.text = value;
          counted();
          drawPreview();
        }),
        count,
      );
      const pictures = fold('Pictures for this section', Boolean(part.images.trim()));
      pictures.append(
        field('Picture links', 'one link per line, up to ' + POST_MOST.images),
        area(part.images, 2, 1700, 'https://…', 'Picture links of section ' + (index + 1), (value) => {
          part.images = value;
          drawPreview();
        }),
      );
      card.append(pictures);
      main.append(card);
    });
    const add = make('button', 'ghost add', '+ Add another section');
    add.type = 'button';
    add.hidden = post.sections.length >= POST_MOST.sections;
    add.addEventListener('click', () => {
      post.sections.push({ title: '', text: '', images: '' });
      drawPost(kind);
    });
    main.append(add);

    // ---- pictures and layout
    const look = fold(
      'Banner, pictures and layout',
      Boolean(post.banner.trim() || post.extra.trim() || post.imagesAt !== 'under' || post.layout !== 'one'),
      'card fields more',
    );
    const where = make('select');
    where.setAttribute('aria-label', 'Where the pictures of a section go');
    where.append(option('under', 'Right under the text of their section'), option('bottom', 'All together at the end of the post'));
    where.value = post.imagesAt;
    where.addEventListener('change', () => {
      post.imagesAt = where.value;
      drawPreview();
    });
    const layout = make('select');
    layout.setAttribute('aria-label', 'One message or one per section');
    layout.append(option('one', 'One long message with all sections'), option('split', 'A message of its own for every section'));
    layout.value = post.layout;
    layout.addEventListener('change', () => {
      post.layout = layout.value;
      drawPreview();
    });
    look.append(
      field('Banner picture', 'optional: a link, shown once at the very top'),
      input(post.banner, 400, 'https://…', 'Banner picture link', (value) => {
        post.banner = value;
        drawPreview();
      }),
      make('p', 'small', BANNER_HINT),
      field('Pictures of a section go'),
      where,
      field('More pictures at the end', 'optional: one link per line, up to ' + POST_MOST.extra),
      area(post.extra, 2, 2500, 'https://…', 'Picture links for the end', (value) => {
        post.extra = value;
        drawPreview();
      }),
      make(
        'p',
        'small',
        'Pictures are links: upload the picture somewhere it stays online (for example in a Discord channel, then copy its link) and paste the link here. MarkBot does not download them; Discord shows them.',
      ),
      field('Messages'),
      layout,
      make('p', 'small', 'Discord allows about 4000 characters in one message. A longer post continues in the next message by itself, in order; the banner is only on the first one.'),
    );
    main.append(look);

    // ---- the Accept button
    const pingCard = fold('Accept button', Boolean(post.notify), 'card fields more');
    const notify = make('select');
    notify.setAttribute('aria-label', 'Role the Accept button gives');
    notify.append(option('', 'No button'));
    for (const role of current.roles)
      notify.append(option(role.id, '@' + role.name, { disabled: role.self !== true && role.id !== post.notify }));
    notify.value = post.notify;
    notify.addEventListener('change', () => {
      post.notify = notify.value;
      if (!post.notify && target.ping === 'role') target.ping = 'none';
      drawPost(kind);
    });
    // optional: a role that goes when a member accepts (an "unverified" role, for example)
    const unrole = make('select');
    unrole.setAttribute('aria-label', 'Role that accepting takes away');
    unrole.append(option('', 'None'));
    for (const role of current.roles)
      if (role.id !== post.notify) unrole.append(option(role.id, '@' + role.name, { disabled: !role.assignable && role.id !== post.unrole }));
    unrole.value = post.unrole && post.unrole !== post.notify ? post.unrole : '';
    unrole.disabled = !post.notify;
    unrole.addEventListener('change', () => (post.unrole = unrole.value));
    const undo = make('label', 'switch');
    const undoInput = make('input');
    undoInput.type = 'checkbox';
    undoInput.checked = post.undo;
    undoInput.disabled = !post.notify;
    undoInput.addEventListener('change', () => {
      post.undo = undoInput.checked;
      drawPreview();
    });
    undo.append(undoInput, make('i'), make('span', '', 'Add a second button that removes the role again'));
    pingCard.append(
      field('Role members get when they press Accept'),
      notify,
      make(
        'p',
        'small',
        'With a role picked, the post ends with an Accept button that gives the member that role. Roles with moderation permissions, and roles above MarkBot\'s own, cannot be picked: anyone can press a button. To post with this button you need the Manage Roles permission yourself.',
      ),
      field('Role that is taken away when they accept', 'optional'),
      unrole,
      make('p', 'small', 'For example a "not verified" role that new members start with. Only roles below MarkBot\'s own role can be taken away.'),
      undo,
    );
    main.append(pingCard);

    // ---- posting
    const sendCard = make('div', 'card fields');
    const channel = make('select');
    channel.setAttribute('aria-label', 'Channel to post in');
    fill(
      channel,
      [['', 'Pick a channel']],
      current.textChannels.map((item) => (item.post ? item : { ...item, label: item.label + ' (MarkBot cannot post here)', disabled: true })),
      target.channel,
      'A channel that is private or gone',
    );
    const picked = make('p', 'small', 'MarkBot picked this channel from its name. Change it if it is the wrong one; nothing is posted until you press the button.');
    picked.hidden = !(target.guessed && target.channel);
    channel.addEventListener('change', (event) => {
      event.stopPropagation(); // where to post is not a setting
      target.channel = channel.value;
      target.guessed = false;
      picked.hidden = true;
    });
    const ping = make('select');
    ping.setAttribute('aria-label', 'Who to ping');
    ping.append(option('none', 'Nobody'), option('everyone', '@everyone'), option('here', '@here (members who are online)'));
    if (post.notify) ping.append(option('role', 'The role of the Accept button'));
    ping.value = target.ping;
    ping.addEventListener('change', (event) => {
      event.stopPropagation();
      target.ping = ping.value;
      drawPreview();
    });
    const go = make('button', 'primary', kind === 'rules' ? 'Save and post the rules' : 'Save and post the announcement');
    go.type = 'button';
    const note = make('p', 'small');
    note.setAttribute('role', 'status');
    go.addEventListener('click', () => {
      const wrong = !postValue(kind) ? 'Write something first.' : postProblem(kind) || (!target.channel ? 'Pick the channel to post in.' : '');
      note.textContent = wrong;
      note.className = wrong ? 'small bad-text' : 'small';
      if (wrong) return;
      current.postSend = { what: kind, channel: target.channel, ping: target.ping };
      $('save').disabled = false;
      $('form').requestSubmit();
    });
    sendCard.append(
      make('h2', 'card-title', 'Post it'),
      field('Channel'),
      channel,
      picked,
      field('Ping'),
      ping,
      make(
        'p',
        'small',
        kind === 'rules'
          ? 'Pinging @everyone takes the Mention Everyone permission, for you and for MarkBot. Posting the rules again removes the rules MarkBot posted before, so the channel has one set.'
          : 'Pinging @everyone takes the Mention Everyone permission, for you and for MarkBot. The post ends with "Posted by" and your name.',
      ),
      go,
      note,
    );

    // ---- the preview
    const preview = make('div', 'post-preview');
    const picture = (label) => make('div', 'dbanner placeholder small-picture', label);
    function drawPreview() {
      preview.replaceChildren();
      const wrong = postProblem(kind);
      if (wrong) preview.append(make('p', 'small bad-text', wrong));
      const value = postValue(kind);
      if (!value) {
        preview.append(make('p', 'small', 'Write a heading or a text and the preview shows up here.'));
        return;
      }
      if (target.ping !== 'none') {
        const role = current.roles.find((item) => item.id === value.notify);
        const who = make('p', 'ping-line');
        who.append(make('span', 'mention', target.ping === 'role' ? '@' + (role ? role.name : 'role') : '@' + target.ping));
        preview.append(who);
      }
      let card = null;
      const open = () => {
        card = make('div', 'dcard panel-preview' + (kind === 'announce' ? ' green' : ''));
        preview.append(card);
      };
      open();
      if (value.banner) card.append(make('div', 'dbanner placeholder', 'Your banner picture'));
      const late = [];
      value.sections.forEach((part, index) => {
        if (index) {
          if (value.layout === 'split') open();
          else card.append(make('hr'));
        }
        if (part.title) card.append(make('h4', '', part.title));
        if (part.text) card.append(richText(part.text));
        if (value.imagesAt === 'bottom') late.push(...part.images);
        else if (part.images.length) {
          const row = make('div', 'picture-row');
          part.images.forEach((_, at) => row.append(picture('Picture ' + (at + 1))));
          card.append(row);
        }
      });
      const end = [...late, ...value.extra];
      if (end.length) {
        const row = make('div', 'picture-row');
        end.forEach((_, at) => row.append(picture('Picture ' + (at + 1))));
        card.append(row);
      }
      if (kind === 'announce') card.append(make('small', '', 'Posted by ' + me.name));
      if (value.notify) {
        const row = make('div', 'dbuttons outside');
        row.append(make('span', 'dbutton yes', '✅ Accept'));
        if (value.undo) row.append(make('span', 'dbutton', '↩️ Remove the role'));
        preview.append(row);
      }
    }
    drawPreview();
    side.append(
      make('h2', 'group-title', 'Preview'),
      preview,
      make('p', 'small', 'Pictures show as boxes here: the page does not load pictures from other sites. In Discord they are shown in full.'),
      sendCard,
    );
    box.append(split);
  }

  // ---- tool pages: giveaways, tickets, alerts and the like -----------------------------------------
  // These pages do not save settings. Each button asks the bot to run the matching command as you,
  // so the bot makes every check it makes in Discord, and the page shows what the bot answered.

  const TOOL_PAGES = ['custom', 'giveaways', 'tickets', 'alerts', 'timed', 'tags', 'community', 'forms', 'economy', 'safety', 'servertools'];
  // the custom message being written or changed on the Custom messages page
  const newCustom = () => ({ id: '', channel: '', title: '', text: '', banner: '', image: '', color: 'blurple' });
  let customDraft = newCustom();

  /** What the bot answered, as plain words: Discord's own marks for times, channels and roles are spelled out. */
  function plainAnswer(text) {
    return String(text || '')
      .replace(/<t:(\d+)(?::\w)?>/g, (_, at) => new Date(Number(at) * 1000).toLocaleString())
      .replace(/<#(\d+)>/g, (_, id) => {
        const found = current && current.textChannels.find((item) => item.id === id);
        return found ? found.label.replace('# ', '#') : 'the channel';
      })
      .replace(/<@&(\d+)>/g, (_, id) => {
        const found = current && current.roles.find((item) => item.id === id);
        return found ? '@' + found.name : 'the role';
      })
      .replace(/<@!?(\d+)>/g, 'a member')
      .replace(/[*`_]{1,3}/g, '')
      .replace(/\n{2,}/g, '\n');
  }

  let toolBusy = false;
  let toolKeep = true; // whether what was typed into a tool form survives the next redraw
  /** Asks the bot to run a command as this visitor and shows its answer on the page it came from. */
  async function runTool(page, command, options) {
    if (!current || toolBusy) return;
    const id = current.id;
    const status = $('status-' + page);
    const say = (text, kind) => {
      status.textContent = text;
      status.className = 'tool-status' + (kind ? ' ' + kind : '');
      status.hidden = !text;
    };
    toolBusy = true;
    drawTools(); // the buttons grey out while the bot is working
    say('Asking MarkBot…');
    const before = current.postResult ? current.postResult.at : 0;
    const finish = (text, kind) => {
      toolBusy = false;
      toolKeep = kind !== 'good'; // done: the form is emptied; refused: it keeps what was typed
      if (kind === 'good' && command === 'message') customDraft = newCustom();
      drawTools();
      toolKeep = true;
      say(text, kind);
    };
    try {
      await api('/api/guild/' + encodeURIComponent(id), { changes: { run: { command, options } } });
    } catch (error) {
      return finish(error.message === 'logged-out' ? '' : error.message, 'bad');
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt < 12 ? 1000 : 3000));
      if (!current || current.id !== id) {
        toolBusy = false;
        return;
      }
      let data;
      try {
        data = await api('/api/guild/' + encodeURIComponent(id));
      } catch {
        return finish('I lost the connection. Reload the page to see whether it worked.', 'bad');
      }
      if (data.waiting) continue;
      const result = data.guild.postResult;
      seen.set(id, data);
      current.postResult = result || null;
      current.tools = data.guild.tools || null;
      if (result && result.what === 'run' && result.at !== before)
        return finish(plainAnswer(result.text), result.ok ? 'good' : 'bad');
      return finish('MarkBot did not answer. Restart the bot with its latest update, then try again.', 'bad');
    }
    return finish('MarkBot seems to be offline right now. It will do this when it is back.', 'bad');
  }

  /** Draws every tool page from what the bot last reported. */
  function drawTools(fresh) {
    if (!current) return;
    const tools = current.tools;
    const channelName = (id) => {
      const found = current.textChannels.find((item) => item.id === id);
      return found ? found.label.replace('# ', '#') : 'a channel that is private or gone';
    };
    const roleName = (id) => {
      const found = current.roles.find((item) => item.id === id);
      return found ? '@' + found.name : 'a role that is gone';
    };
    const card = (title, lead) => {
      const element = make('div', 'card fields');
      element.append(make('h2', 'card-title', title));
      if (lead) element.append(make('p', 'small tool-lead', lead));
      return element;
    };
    const label = (text, hint) => {
      const element = make('label', '', text);
      if (hint) element.append(make('span', 'hint', hint));
      return element;
    };
    const button = (text, kind, run) => {
      const element = make('button', kind, text);
      element.type = 'button';
      element.disabled = toolBusy;
      element.addEventListener('click', run);
      return element;
    };
    // for what cannot be undone: the first press asks, the second does it
    const sureButton = (words, kind, run) => {
      let asked = false;
      const element = button(words, kind, () => {
        if (asked) return run();
        asked = true;
        element.textContent = 'Press again: ' + words.toLowerCase();
        setTimeout(() => {
          asked = false;
          element.textContent = words;
        }, 4000);
      });
      return element;
    };
    const text = (most, placeholder, name) => {
      const element = make('input');
      element.type = 'text';
      element.maxLength = most;
      element.placeholder = placeholder;
      element.autocomplete = 'off';
      element.setAttribute('aria-label', name);
      return element;
    };
    const area = (most, placeholder, name) => {
      const element = make('textarea');
      element.rows = 3;
      element.maxLength = most;
      element.placeholder = placeholder;
      element.setAttribute('aria-label', name);
      return element;
    };
    const pick = (name, choices, value) => {
      const element = make('select');
      element.setAttribute('aria-label', name);
      for (const [key, shown] of choices) element.append(option(key, shown));
      if (value !== undefined) element.value = value;
      // choosing something here is not a setting to save
      element.addEventListener('change', (event) => event.stopPropagation());
      return element;
    };
    const channelPick = (name, selected) => {
      const element = make('select');
      element.setAttribute('aria-label', name);
      fill(
        element,
        [['', 'Pick a channel']],
        current.textChannels.map((item) =>
          item.post ? item : { ...item, label: item.label + ' (MarkBot cannot post here)', disabled: true },
        ),
        selected || '',
        'A channel that is private or gone',
      );
      element.addEventListener('change', (event) => event.stopPropagation());
      return element;
    };
    const rolePick = (name, usable, selected) => {
      const element = make('select');
      element.setAttribute('aria-label', name);
      element.append(option('', 'Pick a role'));
      for (const role of current.roles) element.append(option(role.id, '@' + role.name, { disabled: !usable(role) }));
      element.value = selected || '';
      element.addEventListener('change', (event) => event.stopPropagation());
      return element;
    };
    const row = (title, small, ...buttons) => {
      const element = make('div', 'tool-row');
      const words = make('div');
      words.append(make('b', '', title));
      if (small) words.append(make('small', '', small));
      const side = make('div', 'pills');
      side.append(...buttons);
      element.append(words, side);
      return element;
    };
    const empty = (words) => make('p', 'small', words);
    const need = (page, field, words) => {
      if (field) return true;
      const status = $('status-' + page);
      status.textContent = words;
      status.className = 'tool-status bad';
      status.hidden = false;
      return false;
    };
    const when = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

    for (const page of TOOL_PAGES) {
      const box = $('tool-' + page);
      // what was typed into a form stays while the page is redrawn
      const typed = [...box.querySelectorAll('input, textarea, select')].map((element) => element.value);
      box.replaceChildren();
      if (!tools) {
        box.append(empty('This page works once the bot has been restarted with its latest update.'));
        continue;
      }

      if (page === 'custom') {
        const colours = { blurple: '#5865f2', green: '#57f287', yellow: '#fee75c', red: '#ed4245', pink: '#eb459e', grey: '#80848e', orange: '#f0883e' };
        const posted = tools.messages || [];
        const list = card('Messages MarkBot posted for you', 'Cards in your channels that you can change or delete here at any time. Up to 50. Whatever they say, they cannot ping anyone.');
        if (!posted.length) list.append(empty('There are none yet.'));
        for (const entry of posted)
          list.append(
            row(
              entry.title || entry.text.split('\n')[0].slice(0, 80),
              channelName(entry.channel),
              ...(entry.hidden ? [] : [button('Edit', 'ghost', () => {
                customDraft = { ...entry };
                drawTools();
                $('tool-custom').querySelector('.custom-form').scrollIntoView({ block: 'start' });
              }),
              sureButton('Delete', 'danger', () => {
                if (customDraft.id === entry.id) customDraft = newCustom();
                runTool(page, 'message', { action: 'delete', id: entry.id });
              })]),
            ),
          );

        const editing = Boolean(customDraft.id);
        const form = card(editing ? 'Change the message' : 'Write a new message');
        form.classList.add('custom-form');
        const where = channelPick('Channel for the message', customDraft.channel);
        where.disabled = editing; // a posted message stays in its channel
        where.addEventListener('change', () => (customDraft.channel = where.value));
        const preview = make('div', 'dcard panel-preview');
        const drawPreview = () => {
          preview.replaceChildren();
          preview.style.borderLeftColor = colours[customDraft.color] || colours.blurple;
          if (customDraft.banner.trim()) preview.append(make('div', 'dbanner placeholder', 'Your banner picture'));
          if (customDraft.title.trim()) preview.append(make('h4', '', customDraft.title.trim()));
          if (customDraft.text.trim()) preview.append(richText(customDraft.text.trim()));
          if (customDraft.image.trim()) {
            const pictures = make('div', 'picture-row');
            pictures.append(make('div', 'dbanner placeholder small-picture', 'Your picture'));
            preview.append(pictures);
          }
          if (!preview.children.length) preview.append(make('p', 'small', 'Write a heading or a text and the preview shows up here.'));
        };
        const bind = (element, key) => {
          element.value = customDraft[key];
          element.addEventListener('input', () => {
            customDraft[key] = element.value;
            drawPreview();
          });
          return element;
        };
        const words = bind(area(3500, 'Write the message here. **bold**, *italic*, lists with - and links work.', 'Text of the message'), 'text');
        words.rows = 6;
        const colour = pick('Colour of the bar on the left', Object.keys(colours).map((name) => [name, name[0].toUpperCase() + name.slice(1)]), customDraft.color);
        colour.addEventListener('change', () => {
          customDraft.color = colour.value;
          drawPreview();
        });
        drawPreview();
        const actions = make('div', 'pills tool-actions');
        actions.append(
          button(editing ? 'Save the changes' : 'Post the message', 'primary', () => {
            if (!editing && !need(page, customDraft.channel, 'Pick the channel.')) return;
            if (!need(page, customDraft.title.trim() || customDraft.text.trim(), 'Write a heading or a text.')) return;
            const options = {
              action: editing ? 'edit' : 'send',
              title: customDraft.title.trim(),
              text: customDraft.text.trim(),
              banner: customDraft.banner.trim(),
              image: customDraft.image.trim(),
              color: customDraft.color,
            };
            if (editing) options.id = customDraft.id;
            else options.channel = customDraft.channel;
            runTool(page, 'message', options);
          }),
        );
        if (editing)
          actions.append(
            button('Cancel', 'ghost', () => {
              customDraft = newCustom();
              drawTools();
            }),
          );
        form.append(
          label(editing ? 'Posted in' : 'Channel', editing ? 'a posted message stays in its channel' : ''),
          where,
          label('Heading', 'optional'),
          bind(text(100, 'Useful links', 'Heading of the message'), 'title'),
          label('Text', 'Discord formatting works'),
          words,
          label('Banner picture', 'optional: a link, shown above the heading'),
          bind(text(400, 'https://…', 'Banner picture link'), 'banner'),
          empty(BANNER_HINT),
          label('Picture under the text', 'optional: a link'),
          bind(text(400, 'https://…', 'Picture link'), 'image'),
          label('Colour'),
          colour,
          make('h3', 'preview-title', 'Preview'),
          preview,
          empty('You need Manage Messages in the channel. Pictures show as boxes here; in Discord they are shown in full.'),
          actions,
        );
        box.append(list, form);
      }

      if (page === 'giveaways') {
        const list = card('Giveaways', 'Members enter with a button under the giveaway. Ended ones stay for a week so the winners can be drawn again.');
        if (!tools.giveaways.length) list.append(empty('There are none right now.'));
        for (const entry of tools.giveaways)
          list.append(
            row(
              entry.prize,
              channelName(entry.channel) +
                ' · ' +
                entry.entries +
                (entry.entries === 1 ? ' entry' : ' entries') +
                ' · ' +
                (entry.ended ? 'ended, ' + entry.won + ' winner' + (entry.won === 1 ? '' : 's') : 'ends ' + when(entry.endsAt)),
              entry.ended
                ? button('Draw again', 'ghost', () => runTool(page, 'giveaway', { action: 'reroll', giveaway: entry.id }))
                : sureButton('End now', 'ghost', () => runTool(page, 'giveaway', { action: 'end', giveaway: entry.id })),
            ),
          );
        const form = card('Start a giveaway');
        const prize = text(150, 'A month of Nitro', 'Prize');
        const length = pick('How long it runs', [
          ['30m', '30 minutes'],
          ['1h', '1 hour'],
          ['6h', '6 hours'],
          ['12h', '12 hours'],
          ['1d', '1 day'],
          ['3d', '3 days'],
          ['1w', '1 week'],
          ['2w', '2 weeks'],
        ], '1d');
        const winners = pick('How many winners', [1, 2, 3, 5, 10].map((count) => [String(count), count + (count === 1 ? ' winner' : ' winners')]), '1');
        const where = channelPick('Channel for the giveaway');
        form.append(
          label('Prize'),
          prize,
          label('It runs for'),
          length,
          label('Winners'),
          winners,
          label('Posted in'),
          where,
          button('Start the giveaway', 'primary', () => {
            if (!need(page, prize.value.trim(), 'Say what can be won.') || !need(page, where.value, 'Pick the channel.')) return;
            runTool(page, 'giveaway', {
              action: 'start',
              prize: prize.value.trim(),
              length: length.value,
              winners: Number(winners.value),
              channel: where.value,
            });
          }),
        );
        box.append(list, form);
      }

      if (page === 'tickets') {
        const state = card(
          'Tickets',
          tools.tickets
            ? 'Tickets are on: the button is in ' + channelName(tools.tickets.channel) + ' and ' + roleName(tools.tickets.staff) + ' answers. Open right now: ' + tools.tickets.open + '.'
            : 'Tickets are off. A ticket is a private thread that only the member and your staff role can see; MarkBot stores nothing that is written in one.',
        );
        const where = channelPick('Channel for the ticket button', tools.tickets ? tools.tickets.channel : '');
        const staff = rolePick('Role that answers tickets', () => true, tools.tickets ? tools.tickets.staff : '');
        const words = area(1000, 'Press the button and a private ticket opens, where you can talk to the staff.', 'Text above the ticket button');
        state.append(
          label('Channel the button goes in'),
          where,
          label('Role that answers tickets'),
          staff,
          label('Text above the button', 'optional'),
          words,
          empty('MarkBot needs Create Private Threads, Send Messages in Threads and Manage Threads in that channel, and you need Manage Threads there yourself.'),
        );
        const actions = make('div', 'pills tool-actions');
        actions.append(
          button(tools.tickets ? 'Post the button again' : 'Turn tickets on', 'primary', () => {
            if (!need(page, where.value, 'Pick the channel.') || !need(page, staff.value, 'Pick the staff role.')) return;
            const options = { action: 'setup', channel: where.value, staff: staff.value };
            if (words.value.trim()) options.text = words.value.trim();
            runTool(page, 'tickets', options);
          }),
        );
        if (tools.tickets) actions.append(button('Turn tickets off', 'danger', () => runTool(page, 'tickets', { action: 'off' })));
        state.append(actions);
        box.append(state);
      }

      if (page === 'alerts') {
        const names = { youtube: 'YouTube', twitch: 'Twitch', steam: 'Steam' };
        const list = card('Alerts', 'MarkBot looks every 5 minutes and posts when there is something new. Up to 5 per server.');
        if (!tools.alerts.length) list.append(empty('There are none.'));
        tools.alerts.forEach((entry, index) =>
          list.append(
            row(
              (names[entry.type] || entry.type) + ': ' + entry.label,
              channelName(entry.channel) + (entry.ping !== 'none' ? ' · pings @' + entry.ping : ''),
              button('Remove', 'danger', () => runTool(page, 'alerts', { action: 'remove', number: index + 1 })),
            ),
          ),
        );
        const form = card('Add an alert');
        const type = pick('What to watch', [
          ['youtube', 'A YouTube channel uploads a video'],
          ['twitch', 'A Twitch streamer goes live'],
          ['steam', 'A Steam game has news'],
        ]);
        const name = text(200, '@handle, Twitch name or Steam game number', 'Which one');
        const where = channelPick('Channel for the alert');
        const ping = pick('Who to ping', [
          ['none', 'Nobody'],
          ['everyone', '@everyone'],
          ['here', '@here (members who are online)'],
        ]);
        form.append(
          label('Watch'),
          type,
          label('Which one', 'YouTube: the @handle or channel ID. Twitch: the name. Steam: the number in the store address'),
          name,
          label('Posted in'),
          where,
          label('Ping'),
          ping,
          empty('Twitch is checked through decapi.me, a third-party service; only the streamer\'s name is sent. X, Instagram, TikTok, Kick and Reddit cannot be watched.'),
          button('Add the alert', 'primary', () => {
            if (!need(page, name.value.trim(), 'Say which one to watch.') || !need(page, where.value, 'Pick the channel.')) return;
            runTool(page, 'alerts', { action: 'add', type: type.value, name: name.value.trim(), channel: where.value, ping: ping.value });
          }),
        );
        if (tools.alerts.length >= 5) form.hidden = true;
        box.append(list, form);
      }

      if (page === 'timed') {
        const every = { once: 'once', hour: 'every hour', day: 'every day', week: 'every week' };
        const list = card('Timed messages', 'A text MarkBot posts later, or again and again. It is posted as a card and cannot ping anyone. Up to 5.');
        if (!tools.schedules.length) list.append(empty('There are none.'));
        tools.schedules.forEach((entry, index) =>
          list.append(
            row(
              entry.text.split('\n')[0].slice(0, 90),
              channelName(entry.channel) + ' · next ' + when(entry.next) + ' · ' + (every[entry.every] || entry.every),
              button('Remove', 'danger', () => runTool(page, 'schedule', { action: 'remove', number: index + 1 })),
            ),
          ),
        );
        const form = card('Add a timed message');
        const where = channelPick('Channel for the timed message');
        const words = area(1500, 'Remember to read the rules.', 'Text of the timed message');
        const first = pick('When it is posted first', [
          ['10m', 'In 10 minutes'],
          ['1h', 'In 1 hour'],
          ['6h', 'In 6 hours'],
          ['1d', 'In 1 day'],
          ['1w', 'In 1 week'],
        ], '1h');
        const repeat = pick('How often', [
          ['once', 'Only once'],
          ['hour', 'Again every hour'],
          ['day', 'Again every day'],
          ['week', 'Again every week'],
        ]);
        form.append(
          label('Posted in'),
          where,
          label('Text'),
          words,
          label('First time'),
          first,
          label('Repeat'),
          repeat,
          button('Add the timed message', 'primary', () => {
            if (!need(page, where.value, 'Pick the channel.') || !need(page, words.value.trim(), 'Write the text.')) return;
            runTool(page, 'schedule', { action: 'add', channel: where.value, message: words.value.trim(), first: first.value, repeat: repeat.value });
          }),
        );
        if (tools.schedules.length >= 5) form.hidden = true;

        const stuck = card('Sticky messages', 'A text that stays at the bottom of a channel: after members write, MarkBot posts it again and removes its older copy. One per channel, in up to 5 channels.');
        if (!tools.stickies.length) stuck.append(empty('There are none.'));
        for (const entry of tools.stickies)
          stuck.append(
            row(
              entry.text.split('\n')[0].slice(0, 90),
              channelName(entry.channel),
              ...(entry.hidden ? [] : [button('Remove', 'danger', () => runTool(page, 'sticky', { action: 'remove', channel: entry.channel }))]),
            ),
          );
        const stickWhere = channelPick('Channel for the sticky message');
        const stickWords = area(1500, 'Read the pinned rules before you post.', 'Text of the sticky message');
        stuck.append(
          label('Channel'),
          stickWhere,
          label('Text'),
          stickWords,
          empty('You need Manage Messages in that channel.'),
          button('Set the sticky message', 'primary', () => {
            if (!need(page, stickWhere.value, 'Pick the channel.') || !need(page, stickWords.value.trim(), 'Write the text.')) return;
            runTool(page, 'sticky', { action: 'set', channel: stickWhere.value, text: stickWords.value.trim() });
          }),
        );
        box.append(list, form, stuck);
      }

      if (page === 'tags') {
        const list = card('Tags', "Your server's saved answers. Anyone shows one in Discord with /tag name:… Up to 50.");
        if (!tools.tags.length) list.append(empty('There are none yet.'));
        for (const entry of tools.tags)
          list.append(
            row(
              entry.name,
              entry.text.split('\n')[0].slice(0, 110),
              button('Remove', 'danger', () => runTool(page, 'tag', { action: 'remove', name: entry.name })),
            ),
          );
        const form = card('Add or change a tag');
        const name = text(30, 'ip', 'Name of the tag');
        const words = area(1500, 'play.example.com', 'Text of the tag');
        form.append(
          label('Name', 'letters, numbers, - and _. An existing name is replaced'),
          name,
          label('What it says'),
          words,
          button('Save the tag', 'primary', () => {
            if (!need(page, name.value.trim(), 'Give the tag a name.') || !need(page, words.value.trim(), 'Write what it says.')) return;
            runTool(page, 'tag', { action: 'add', name: name.value.trim(), text: words.value.trim() });
          }),
        );
        box.append(list, form);
      }

      if (page === 'community') {
        const ideas = card(
          'Suggestions',
          tools.suggestChannel
            ? 'Ideas posted with /suggest go to ' + channelName(tools.suggestChannel) + '. Everyone votes with buttons; members with Manage Server approve or deny.'
            : 'Suggestions are off. Pick a channel and members can post ideas with /suggest that everyone votes on.',
        );
        const ideaWhere = channelPick('Channel for suggestions', tools.suggestChannel || '');
        const ideaActions = make('div', 'pills tool-actions');
        ideaActions.append(
          button('Use this channel', 'primary', () => {
            if (need(page, ideaWhere.value, 'Pick the channel.')) runTool(page, 'suggest', { channel: ideaWhere.value });
          }),
        );
        if (tools.suggestChannel) ideaActions.append(button('Turn suggestions off', 'danger', () => runTool(page, 'suggest', { setup: 'off' })));
        ideas.append(label('Ideas are posted in'), ideaWhere, ideaActions);

        const days = card(
          'Birthdays',
          tools.birthdayChannel
            ? 'Birthday wishes go to ' + channelName(tools.birthdayChannel) + ' at 09:00 UTC. Members save their day with /birthday; only the day and month are kept.'
            : 'No birthday channel yet. Pick one and members who saved their day with /birthday get a wish there.',
        );
        const dayWhere = channelPick('Channel for birthday wishes', tools.birthdayChannel || '');
        days.append(
          label('Wishes are posted in'),
          dayWhere,
          button('Use this channel', 'primary', () => {
            if (need(page, dayWhere.value, 'Pick the channel.')) runTool(page, 'birthday', { channel: dayWhere.value });
          }),
        );
        box.append(ideas, days);
      }

      if (['forms', 'economy', 'safety'].includes(page) && tools.raid === undefined) {
        box.append(empty('This page works once the bot has been restarted with its latest update.'));
        continue;
      }
      // a channel only the team can see: the page names those to administrators only
      const privatePick = (name, selected) => {
        const element = channelPick(name, selected);
        for (const item of current.textChannels)
          if (item.open) for (const choice of element.options) if (choice.value === item.id && choice.value !== selected) choice.disabled = true;
        return element;
      };
      const onlyPrivate = current.textChannels.some((item) => !item.open)
        ? 'Channels everyone can read are greyed out.'
        : 'You see no private channel here. Make one, or ask an administrator: this page only names private channels to them.';

      if (page === 'forms') {
        const list = card('Application forms', 'A card with an Apply button. The answers arrive in a private channel, where members with Manage Roles accept or turn down. Up to 10.');
        const forms = tools.forms;
        if (!forms.length) list.append(empty('There are none yet.'));
        forms.forEach((entry, index) =>
          list.append(
            row(
              entry.name,
              entry.hidden ? 'In a private channel' : channelName(entry.channel) + ' · answers in ' + channelName(entry.results) + (entry.role ? ' · gives ' + roleName(entry.role) : '') + ' · ' + entry.questions + (entry.questions === 1 ? ' question' : ' questions'),
              sureButton('Close', 'danger', () => runTool(page, 'form', { action: 'close', number: index + 1 })),
            ),
          ),
        );
        const form = card('Open a form');
        const name = text(45, 'Moderator application', 'Name of the form');
        const words = area(1000, 'We are looking for two more moderators.', 'Text above the Apply button');
        const questions = [1, 2, 3, 4, 5].map((at) => text(45, at === 1 ? 'Why do you want to join the team?' : '', 'Question ' + at));
        const where = channelPick('Channel for the Apply button');
        const results = privatePick('Private channel for the answers');
        const role = rolePick('Role for people you accept', (item) => item.assignable !== false);
        form.append(
          label('What is it for?'), name,
          label('Text above the button', 'optional'), words,
          label('Questions', 'one to five, 45 characters each'), ...questions,
          label('The Apply button goes in'), where,
          label('Your team gets the answers in'), results, empty(onlyPrivate),
          label('Role people get when you accept them', 'optional'), role,
          button('Open the form', 'primary', () => {
            const asked = questions.map((field) => field.value.trim()).filter(Boolean);
            if (!need(page, name.value.trim(), 'Give the form a name.') || !need(page, asked.length, 'Write at least one question.')) return;
            if (!need(page, where.value, 'Pick the channel for the button.') || !need(page, results.value, 'Pick the private channel for the answers.')) return;
            const options = { action: 'create', name: name.value.trim(), channel: where.value, results: results.value };
            asked.forEach((question, index) => (options['question' + (index + 1)] = question));
            if (words.value.trim()) options.text = words.value.trim();
            if (role.value) options.role = role.value;
            runTool(page, 'form', options);
          }),
        );
        const invites = card(
          'Counting invites',
          tools.invites
            ? 'On. Members see how many people they invited with /util invites, and the best inviters with show: best inviters. People who leave again and brand-new accounts do not count.'
            : 'Off. Turn it on and members can see how many people they invited, and who invited the most.',
        );
        const switches = make('div', 'pills tool-actions');
        if (tools.invites)
          switches.append(
            sureButton('Start again from zero', 'ghost', () => runTool(page, 'countinvites', { action: 'reset' })),
            sureButton('Turn off', 'danger', () => runTool(page, 'countinvites', { action: 'off' })),
          );
        else switches.append(button('Count invites', 'primary', () => runTool(page, 'countinvites', { action: 'on' })));
        invites.append(switches);
        box.append(list, form, invites);
      }

      if (page === 'economy') {
        const own = tools.coin || {};
        const look = card('Your own coin', 'Only the look changes: everyone keeps the same wallet in every server. Coins can never be bought with real money.');
        look.append(
          row(own.name || 'MarkCoins', /^</.test(own.emoji || '') ? 'With one of your server\'s emojis' : own.emoji ? 'With ' + own.emoji : 'With MarkBot\'s own coin', ...(own.name || own.emoji ? [button('Back to MarkCoins', 'ghost', () => runTool(page, 'coin', { action: 'reset' }))] : [])),
        );
        const emoji = text(60, '🥷 or :name: of a server emoji', 'Emoji of the coin');
        const name = text(24, 'Shurikens', 'Name of the coins');
        look.append(
          label('Emoji', 'an ordinary one, or the name of one of your server\'s'), emoji,
          label('What the coins are called'), name,
          button('Save the coin', 'primary', () => {
            if (!need(page, emoji.value.trim() || name.value.trim(), 'Fill in an emoji or a name.')) return;
            const options = {};
            if (emoji.value.trim()) options.emoji = emoji.value.trim();
            if (name.value.trim()) options.name = name.value.trim();
            runTool(page, 'coin', options);
          }),
        );
        const what = card('What members can do', 'Switch the whole economy off on the Modules page.');
        for (const [title, about] of [
          ['/eco daily, /eco work', 'Coins every day, and jobs from dog walker to astronaut'],
          ['/eco fish, hunt, dig, scavenge', 'Finds from old boots to dinosaur skulls'],
          ['/eco shop, buy, sell, use, inventory', 'Tools, lucky clovers, mystery boxes and things to show off'],
          ['/eco pet', 'Six pets to feed, play with and get presents from'],
          ['/eco rob, bet, give, bank', 'Steal, gamble, share, and keep coins safe'],
          ['/eco balance, rich, quests', 'The wallet, the richest members and three tasks a day'],
        ])
          what.append(row(title, about));
        box.append(look, what);
      }

      if (page === 'safety') {
        const reports = card(
          'Reports',
          tools.reports
            ? 'On. Reports go to ' + channelName(tools.reports.channel) + (tools.reports.role ? ' and ping ' + roleName(tools.reports.role) : '') + '. Members right-click a message, then Apps, then Report to moderators.'
            : 'Off. Turn them on and members can right-click a message and report it to your team.',
        );
        const reportWhere = privatePick('Private channel for reports', tools.reports ? tools.reports.channel : '');
        const reportRole = rolePick('Role to ping with every report', () => true, tools.reports ? tools.reports.role : '');
        const reportActions = make('div', 'pills tool-actions');
        reportActions.append(
          button(tools.reports ? 'Save' : 'Turn reports on', 'primary', () => {
            if (!need(page, reportWhere.value, 'Pick a private channel.')) return;
            const options = { action: 'set', channel: reportWhere.value };
            if (reportRole.value) options.role = reportRole.value;
            runTool(page, 'reports', options);
          }),
        );
        if (tools.reports) reportActions.append(button('Turn off', 'danger', () => runTool(page, 'reports', { action: 'off' })));
        reports.append(
          label('Reports go to'), reportWhere, empty(onlyPrivate),
          label('Role to ping', 'optional'), reportRole,
          empty('Nobody can flood you: one report a minute, 5 an hour and 10 a day for each person.'),
          reportActions,
        );

        const raid = tools.raid;
        const guard = card('Raid protection', raid ? 'On. Your team is warned when many people join within a minute.' : 'Off. Turn it on to be warned when many people join within a minute.');
        const guardWhere = channelPick('Channel for raid warnings', raid ? raid.channel : '');
        const joins = pick('Joins within a minute that count as a raid', [5, 10, 15, 20, 30, 50, 100].map((many) => [String(many), many + ' people']), '10');
        if (raid && ![...joins.options].some((choice) => choice.value === String(raid.joins))) joins.append(option(String(raid.joins), raid.joins + ' people'));
        if (raid) joins.value = String(raid.joins);
        const invites = pick('What happens to invites', [['pause', 'Pause them for an hour'], ['leave open', 'Leave them open']], raid && !raid.pause ? 'leave open' : 'pause');
        const age = pick('How old an account has to be', [['0', 'Do not check'], ...[1, 3, 7, 14, 30, 60, 90].map((days) => [String(days), days + (days === 1 ? ' day' : ' days')])], '0');
        if (raid && ![...age.options].some((choice) => choice.value === String(raid.age))) age.append(option(String(raid.age), raid.age + ' days'));
        if (raid) age.value = String(raid.age);
        const young = pick('What happens to accounts that are too new', [['warn us', 'Warn us'], ['kick them', 'Kick them, and tell them when they can join']], raid && raid.kick ? 'kick them' : 'warn us');
        const guardActions = make('div', 'pills tool-actions');
        guardActions.append(
          button(raid ? 'Save' : 'Turn raid protection on', 'primary', () => {
            if (!need(page, guardWhere.value, 'Pick the channel for the warnings.')) return;
            runTool(page, 'raid', { action: 'on', channel: guardWhere.value, joins: Number(joins.value), invites: invites.value, account_age: Number(age.value), new_accounts: young.value });
          }),
        );
        if (raid) guardActions.append(button('Turn off', 'danger', () => runTool(page, 'raid', { action: 'off' })));
        guard.append(
          label('Warnings go to'), guardWhere,
          label('It is a raid when this many join in a minute'), joins,
          label('Invites during a raid'), invites,
          label('How old a new member\'s account has to be'), age,
          label('Accounts that are newer'), young,
          guardActions,
        );
        box.append(reports, guard);

        // only once Discord lets the bot read messages
        if (tools.canLog) {
          const log = tools.msgLog;
          const messages = card('Message log', log ? 'On. Deleted' + (log.edits === false ? '' : ' and edited') + ' messages go to ' + channelName(log.channel) + '.' : 'Off. Turn it on to see deleted and edited messages in a private channel. Tell your members about it, for example in your rules.');
          const logWhere = privatePick('Private channel for the message log', log ? log.channel : '');
          const edits = pick('Edited messages', [['yes', 'Log them too'], ['no', 'Only deleted messages']], log && log.edits === false ? 'no' : 'yes');
          const hidden = pick('Private channels', [['no', 'Leave them out'], ['yes', 'Log them too (administrators only)']], log && log.hidden ? 'yes' : 'no');
          const logActions = make('div', 'pills tool-actions');
          logActions.append(
            button(log ? 'Save' : 'Turn the log on', 'primary', () => {
              if (need(page, logWhere.value, 'Pick a private channel.')) runTool(page, 'messagelog', { action: 'on', channel: logWhere.value, edits: edits.value, private_channels: hidden.value });
            }),
          );
          if (log) logActions.append(button('Turn off', 'danger', () => runTool(page, 'messagelog', { action: 'off' })));
          messages.append(label('The log goes to'), logWhere, empty(onlyPrivate), label('Edited messages'), edits, label('Private channels'), hidden, logActions);
          box.append(messages);
        }
      }

      if (page === 'servertools') {
        const filters = card(
          "Discord's message filters",
          'These switch on Discord\'s own AutoMod rules. Discord checks the messages and blocks them; MarkBot cannot read messages and only makes the rules. Members with Manage Server are never filtered.',
        );
        for (const [key, title, about] of [
          ['words', 'Bad words', "Discord's lists of swear words, slurs and sexual content"],
          ['spam', 'Spam', 'Messages Discord recognises as spam'],
          ['mentions', 'Mass mentions', 'More than 6 members or roles mentioned at once'],
          ['invites', 'Invite links', 'Links that invite people to other Discord servers'],
        ])
          filters.append(
            row(
              title,
              about,
              button('On', 'ghost', () => runTool(page, 'automod', { filter: key, switch: 'on' })),
              button('Off', 'ghost', () => runTool(page, 'automod', { filter: key, switch: 'off' })),
            ),
          );
        filters.append(button('Show which filters are on', 'ghost', () => runTool(page, 'automod', {})));

        const counters = card('Counter channels', 'A channel at the top of the server whose name shows a number, updated every 10 minutes. Nobody can join it. Up to 4. You and MarkBot need Manage Channels.');
        for (const [key, title] of [
          ['members', 'Members'],
          ['humans', 'Humans'],
          ['bots', 'Bots'],
          ['boosts', 'Boosts'],
          ['roles', 'Roles'],
          ['channels', 'Channels'],
        ]) {
          const on = tools.counters.includes(key);
          counters.append(
            row(
              title,
              on ? 'There is a counter channel for this' : 'No counter channel',
              on
                ? button('Remove', 'danger', () => runTool(page, 'statchannel', { action: 'remove', type: key }))
                : button('Add', 'ghost', () => runTool(page, 'statchannel', { action: 'add', type: key })),
            ),
          );
        }

        const verify = card('Verify button', 'Posts a message with a Verify button. Pressing it gives the role that opens the rest of your server. Nothing is stored for it.');
        const role = rolePick('Role the Verify button gives', (item) => item.self === true);
        const where = channelPick('Channel for the Verify button');
        const words = text(1000, 'Press the button to get access to the server.', 'Text above the Verify button');
        verify.append(
          label('Role members get'),
          role,
          label('Posted in'),
          where,
          label('Text above the button', 'optional'),
          words,
          empty('You and MarkBot need Manage Roles. Roles with moderation permissions, and roles above MarkBot\'s own, cannot be picked.'),
          button('Post the Verify button', 'primary', () => {
            if (!need(page, role.value, 'Pick the role.') || !need(page, where.value, 'Pick the channel.')) return;
            const options = { role: role.value, channel: where.value };
            if (words.value.trim()) options.text = words.value.trim();
            runTool(page, 'verify', options);
          }),
        );
        box.append(filters, counters, verify);
      }

      // put back what was typed, where the page still has the same fields
      const fields = [...box.querySelectorAll('input, textarea, select')];
      if (page !== 'custom' && !fresh && toolKeep && fields.length === typed.length) fields.forEach((element, index) => (element.value = typed[index]));
    }
  }

  // ---- live updates ---------------------------------------------------------------------------
  // The bot sends the service what changed in Discord every few seconds. While a server is open,
  // the page asks for it again now and then, so a new channel, a renamed role or a setting changed
  // with a command shows up without a reload.

  const LIVE_EVERY = 8000;
  let liveBusy = false;

  /** True while a refresh would get in the visitor's way: unsaved changes, a save on its way, a field in use. */
  function liveBlocked() {
    if (!$('autosync').checked || document.hidden || !token() || !current || !current.loaded) return true;
    if ($('view-settings').hidden || !$('savebar').hidden || !$('switch-menu').hidden) return true;
    if (Object.keys(changes()).length) return true;
    const active = document.activeElement;
    return Boolean(active && $('form').contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName));
  }

  async function liveCheck() {
    if (liveBusy || liveBlocked()) return;
    const id = current.id;
    const mine = opening;
    liveBusy = true;
    try {
      const data = await api('/api/guild/' + encodeURIComponent(id));
      // the visitor moved on or started changing things while this was on its way
      if (mine !== opening || !current || current.id !== id || data.waiting || liveBlocked()) return;
      const known = seen.get(id);
      seen.set(id, data);
      if (known && JSON.stringify(known) === JSON.stringify(data)) return;
      // redraw in place: same page, same scroll position, the phone menu as it was
      const x = window.scrollX;
      const y = window.scrollY;
      const menu = $('view-settings').classList.contains('menu-open');
      render(data);
      setMenu(menu);
      window.scrollTo(x, y);
    } catch {
      // offline or the service is busy: the next round tries again
    } finally {
      liveBusy = false;
    }
  }
  // the Auto sync switch in the side menu; this browser remembers the choice
  $('autosync').checked = kept.getItem('mb-sync') !== 'off';
  $('autosync').addEventListener('change', () => {
    kept.setItem('mb-sync', $('autosync').checked ? 'on' : 'off');
    if ($('autosync').checked) liveCheck();
  });
  setInterval(liveCheck, LIVE_EVERY);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) liveCheck();
  });

  // ---- start ----------------------------------------------------------------------------------

  $('login').addEventListener('click', login);
  $('logout').addEventListener('click', () => logout());
  $('back').addEventListener('click', () => {
    if (unsavedBlocks()) return;
    current = null;
    opening++;
    $('savebar').hidden = true;
    showServers();
  });
  $('menu-toggle').addEventListener('click', () => setMenu(!$('view-settings').classList.contains('menu-open')));
  $('scrim').addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMenu(false);
  });
  $('sidenav').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-panel]');
    if (button) showPanel(button.dataset.panel);
  });
  // the server menu: opens on its button, closes on Escape or a click anywhere else
  $('switch').addEventListener('click', () => openMenu($('switch-menu').hidden));
  document.addEventListener('click', (event) => {
    if (!$('switcher').contains(event.target)) openMenu(false);
  });
  $('switcher').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      openMenu(false);
      $('switch').focus();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !$('switch-menu').hidden) {
      event.preventDefault();
      const items = [...$('switch-menu').querySelectorAll('button')];
      const at = items.indexOf(document.activeElement);
      const next = items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
      if (next) next.focus();
    }
  });
  // the "+ Insert…" menus under the welcome and goodbye texts
  for (const menu of $('form').querySelectorAll('select[data-insert]')) {
    menu.addEventListener('change', (event) => {
      event.stopPropagation(); // the menu itself is not a setting
      const picked = menu.value;
      menu.value = '';
      if (picked) insertInto($(menu.dataset.insert), picked);
    });
  }
  $('goodbye-kind').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-kind]');
    if (!button) return;
    goodbyeKind = button.dataset.kind;
    drawPreviews();
  });
  $('add-panel').addEventListener('click', () => {
    if (!current) return;
    current.panels.push({
      id: 'new-' + randomText().slice(0, 12),
      channel: current.textChannels.length ? current.textChannels[0].id : '',
      title: 'Pick your roles',
      text: '',
      roles: [],
      single: false,
      style: 'buttons',
      banner: '',
    });
    drawPanels();
    touched();
  });
  $('discard').addEventListener('click', () => {
    if (current) showSettings(current.id);
  });
  $('voiceHub').addEventListener('change', () => ($('voiceHubNew').hidden = $('voiceHub').value !== 'new'));
  for (const kind of CARD_KINDS) {
    $(kind + 'Banner').addEventListener('change', () => showUpload(kind));
    $(kind + 'File').addEventListener('change', (event) => {
      event.stopPropagation(); // not a setting by itself: it becomes one when the upload is done
      choosePicture(kind);
    });
  }

  $('levelColorOn').addEventListener('change', () => {
    $('levelColor').disabled = !$('levelColorOn').checked;
    drawLevelCard();
  });
  $('levelColor').addEventListener('input', drawLevelCard);
  $('add-reward').addEventListener('click', () => {
    if (!current) return;
    const top = current.rewards.reduce((most, entry) => Math.max(most, entry.level), 0);
    current.rewards.push({ level: Math.min(500, top + 5), role: '' });
    drawRewards();
  });
  for (const button of document.querySelectorAll('button[data-shuffle]'))
    button.addEventListener('click', () => {
      if (!current) return;
      shuffle(button.dataset.shuffle);
      drawPreviews();
    });
  for (const seg of document.querySelectorAll('.seg.nitro'))
    seg.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-nitro]');
      if (!button) return;
      nitro = button.dataset.nitro === 'yes';
      drawPreviews();
    });
  $('form').addEventListener('submit', save);
  $('form').addEventListener('change', touched);
  $('form').addEventListener('input', (event) => {
    if (typing(event.target)) touched(event);
  });
  window.addEventListener('beforeunload', (event) => {
    if (current && current.loaded && Object.keys(changes()).length) event.preventDefault();
  });

  $('remember').checked = remembered();
  readLogin();
  if (token()) showServers();
  else show('login');
})();
