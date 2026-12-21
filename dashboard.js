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
  const REDIRECT = location.origin + location.pathname;
  const INVITE =
    'https://discord.com/api/oauth2/authorize?client_id=' +
    CLIENT_ID +
    '&permissions=8&scope=applications.commands%20bot';
  const TEXT = [0, 5];
  const VOICE = [2, 13];

  // How the modules are grouped on a server's page, and which of them have a settings page.
  const GROUPS = [
    { title: 'Members', ids: ['welcome', 'goodbye', 'departures', 'autorole'] },
    { title: 'Music and voice', ids: ['music', 'voice'] },
    { title: 'Moderation and tools', ids: ['moderation', 'info', 'util', 'math', 'text'] },
    { title: 'Fun', ids: ['fun', 'image', 'anime', 'nsfw'] },
    { title: 'Other', ids: null }, // anything the bot adds later
  ];
  const SETTINGS_OF = { welcome: 'welcome', goodbye: 'goodbye', autorole: 'members', music: 'music', voice: 'voice' };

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

  function showPanel(name) {
    for (const section of $('form').querySelectorAll('section[data-panel]'))
      section.hidden = section.dataset.panel !== name;
    panel = name;
    for (const button of $('sidenav').querySelectorAll('button'))
      button.classList.toggle('on', button.dataset.panel === name);
    window.scrollTo(0, 0);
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

    for (const group of GROUPS) {
      const members = (group.ids || [...byId.keys()].filter((id) => !used.has(id)))
        .map((id) => byId.get(id))
        .filter(Boolean);
      if (!members.length) continue;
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
          make('div', 'module-icon', feature.emoji || '🧩'),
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
          const open = make('button', 'ghost', 'Settings');
          open.type = 'button';
          open.addEventListener('click', () => showPanel(SETTINGS_OF[feature.id]));
          actions.append(open);
        }
        card.append(top, make('h3', '', feature.label), make('p', '', feature.about || ''), actions);
        grid.append(card);
      }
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
        if (
          current &&
          Object.keys(changes()).length &&
          !window.confirm('Leave this server without saving your changes?')
        )
          return;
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
    };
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
    fill($('autorole'), [['', 'None']], roles(true), settings.autorole, 'A role that no longer exists');
    fill($('djRole'), [['', 'None']], roles(false), settings.djRole, 'A role that no longer exists');
    $('welcomeText').value = settings.welcomeText || '';
    $('goodbyeText').value = settings.goodbyeText || '';
    fill(
      $('voiceHub'),
      [['', 'Off: no join-to-create rooms']],
      channels([2], '🔊'),
      settings.voiceHub,
      'A private channel (kept as it is)',
    );
    $('voiceName').value = settings.voiceName || '';
    $('voiceName').placeholder = data.voiceName || "{name}'s Room";
    $('voiceBlocked').value = (Array.isArray(settings.voiceBlocked) ? settings.voiceBlocked : []).join(', ');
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
      autorole: pick('autorole'),
      djRole: pick('djRole'),
      welcomeText: $('welcomeText').value.trim() || null,
      goodbyeText: $('goodbyeText').value.trim() || null,
      djOnly: $('djOnly').checked,
      autoplay: $('autoplay').checked,
      voiceHub: pick('voiceHub'),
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
      const same = Array.isArray(now[key])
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
    const dirty = Object.keys(changes()).length > 0;
    $('save').disabled = !dirty;
    $('discard').hidden = !dirty;
    $('savebar').hidden = !dirty;
    if (dirty) setStatus('You have unsaved changes.');
    // the cards show what the form holds: redraw them, except while someone is typing a text
    if (!event || !typing(event.target)) drawModules();
  }

  async function save(event) {
    event.preventDefault();
    if (!current) return;
    const changed = changes();
    if (!Object.keys(changed).length) return;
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

    // the bot picks changes up every few seconds: wait for it, for up to a minute
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      if (!current || current.id !== id) return; // the visitor moved on
      try {
        const data = await api('/api/guild/' + encodeURIComponent(id));
        if (!data.waiting) {
          seen.set(id, data);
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

  // ---- start ----------------------------------------------------------------------------------

  $('login').addEventListener('click', login);
  $('logout').addEventListener('click', () => logout());
  $('back').addEventListener('click', () => {
    current = null;
    opening++;
    $('savebar').hidden = true;
    showServers();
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
  $('discard').addEventListener('click', () => {
    if (current) showSettings(current.id);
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
