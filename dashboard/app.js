// Token Radar dashboard.
//
// Plain browser script, no modules and no network calls. It reads the
// snapshot board the entry program leaves on window.RADAR and paints the
// ranked board into the page element with id "board". When that data
// object is missing the script quietly does nothing.

(function () {
  'use strict';

  var data = window.RADAR;
  if (!data) return;
  var boardEl = document.getElementById('board');
  if (!boardEl) return;

  // ------------------------------------------------------------------
  // Small helpers. The snapshot object uses one fixed set of field
  // names, so every read below names its field directly.
  // ------------------------------------------------------------------

  function asList(value) {
    return Array.isArray(value) ? value : [];
  }

  function clampNum(value, low, high) {
    if (value < low) return low;
    if (value > high) return high;
    return value;
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ------------------------------------------------------------------
  // Model settings, read straight from the snapshot fields.
  // ------------------------------------------------------------------

  var model = data.model;
  var modelVersion = data.model_version;
  var snapshotDate = data.as_of;
  var floorUsd = data.floor_usd;

  var baseMultiple = model.base_multiple;
  var growthFloor = model.growth_floor;
  var growthCap = model.growth_cap;
  var growthWeight = model.growth_weight;
  var maturityFloor = model.maturity_floor;
  var maturityDays = model.maturity_days;
  var maturityRange = model.maturity_range;
  var breadthWeight = model.breadth_weight;
  var breadthCap = model.breadth_cap;
  var unknownAgeDays = model.unknown_age_days;

  // ------------------------------------------------------------------
  // Row accessors. Each getter names the one snapshot field it reads.
  // ------------------------------------------------------------------

  function rowSlug(row) { return row.slug || ''; }
  function rowName(row) { return row.name || row.slug || 'Unnamed'; }
  function rowCategory(row) { return row.category || null; }
  function rowChains(row) {
    return Array.isArray(row.chains) ? row.chains : [];
  }
  function rowTvl(row) {
    return typeof row.tvl_usd === 'number' ? row.tvl_usd : 0;
  }
  function rowChange(row) {
    return row.change_7d == null ? null : row.change_7d;
  }
  function rowAge(row) {
    return row.age_days == null ? null : row.age_days;
  }
  function rowImplied(row) {
    return row.implied_value_usd == null ? null : row.implied_value_usd;
  }
  function rowMcap(row) {
    return row.mcap_usd == null ? null : row.mcap_usd;
  }
  function rowReason(row) {
    return row.reason == null ? 'set aside' : row.reason;
  }
  function rowRank(row) { return row.rank; }
  function rowGrowthMult(row) { return row.growth_multiplier; }
  function rowMaturityMult(row) { return row.maturity_multiplier; }
  function rowBreadthMult(row) { return row.breadth_multiplier; }

  // The ranked board, the live list and the set-aside list.
  var boardRows = asList(data.rows);
  var liveRows = asList(data.live);
  var setAsideRows = asList(data.set_aside);
  var watchlistSlugs = asList(data.watchlist_slugs);
  var watchlistSet = {};
  watchlistSlugs.forEach(function (slug) { watchlistSet[slug] = true; });

  var watchlistSize = data.watchlist_size;
  var boardSize = data.board_size;
  var earlySize = data.early_size;
  var liveSize = data.live_size;
  var setAsideSize = data.set_aside_size;
  var totalImplied = data.total_implied_usd;

  // ------------------------------------------------------------------
  // Formatters.
  // ------------------------------------------------------------------

  var wholeMoney = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 0
  });

  function money(value) {
    if (value == null || !isFinite(value)) return 'n/a';
    if (value >= 1000000000) return '$' + (value / 1000000000).toFixed(2) + 'B';
    if (value >= 1000000) return '$' + (value / 1000000).toFixed(1) + 'M';
    if (value >= 1000) return '$' + Math.round(value / 1000) + 'K';
    return wholeMoney.format(value);
  }

  function pct(value) {
    if (value == null || !isFinite(value)) return 'n/a';
    return (value > 0 ? '+' : '') + value.toFixed(2) + '%';
  }

  function ageText(value) {
    if (value == null) return 'unknown';
    if (value >= 365) return (value / 365).toFixed(1) + 'y';
    return Math.round(value) + 'd';
  }

  // ------------------------------------------------------------------
  // Scoring: the same arithmetic the model uses, recomputed here.
  // ------------------------------------------------------------------

  function multipliers(row) {
    var change = rowChange(row);
    var held = clampNum(change == null ? 0 : change, growthFloor, growthCap);
    var growth = 1 + (held / 100) * growthWeight;
    var age = rowAge(row);
    var ageUsed = age == null ? unknownAgeDays : age;
    var cappedAge = clampNum(ageUsed, 0, maturityDays);
    var maturity = maturityFloor + (cappedAge / maturityDays) * maturityRange;
    var chains = rowChains(row).length;
    var breadth = 1 + breadthWeight * Math.min(chains, breadthCap);
    var implied = Math.max(1, Math.round(
      rowTvl(row) * baseMultiple * growth * maturity * breadth
    ));
    return {
      growth: growth, maturity: maturity, breadth: breadth,
      ageUsed: ageUsed, implied: implied
    };
  }

  function impliedOf(row) {
    var stored = rowImplied(row);
    return stored == null ? multipliers(row).implied : stored;
  }

  // ------------------------------------------------------------------
  // Farm plan, derived on the page exactly as the model derives it.
  // ------------------------------------------------------------------

  function capitalFor(row) {
    var tvl = rowTvl(row);
    if (tvl >= 5000000000) return 250;
    if (tvl >= 1000000000) return 150;
    if (tvl >= 100000000) return 100;
    return 50;
  }

  function holdFor(row) {
    var age = rowAge(row);
    if (age == null) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function chainFor(row) {
    var chains = rowChains(row);
    return chains.length ? chains[0] : 'its main chain';
  }

  // Pick the farming action from the lowercased category, first match wins.
  function actionFor(row, capital, chain) {
    var name = rowName(row);
    var cat = String(rowCategory(row) || '').toLowerCase();
    var cash = '$' + capital;
    if (cat.indexOf('lend') !== -1 || cat.indexOf('cdp') !== -1 ||
        cat.indexOf('collateral') !== -1) {
      return ['Supply ', cash, ' of USDC to ', name, ' on ', chain,
        ' and keep the position open', '.'].join('');
    }
    if (cat.indexOf('dex') !== -1 || cat.indexOf('yield') !== -1 ||
        cat.indexOf('leveraged farm') !== -1) {
      return ['Provide ', cash, ' of liquidity to ', name, "'s",
        ' main pool on ', chain, ' and keep the position open', '.'].join('');
    }
    if (cat.indexOf('bridge') !== -1) {
      return ['Bridge ', cash, ' of USDC to ', chain, ' through ', name,
        ' and use the bridged funds in its app', '.'].join('');
    }
    if (cat.indexOf('staking') !== -1 || cat.indexOf('restak') !== -1) {
      return ['Stake ', cash, ' of the chain', "'s",
        ' staking asset through ', name, ' and keep the receipt', '.'].join('');
    }
    if (cat.indexOf('perpetual') !== -1 || cat.indexOf('derivative') !== -1 ||
        cat.indexOf('option') !== -1 || cat.indexOf('synthetic') !== -1) {
      return ['Deposit ', cash, ' of USDC as margin on ', name,
        ' and open one small hedged position', '.'].join('');
    }
    if (cat.indexOf('prediction') !== -1) {
      return ['Fund ', cash, ' and place one market position on ',
        name, '.'].join('');
    }
    if (cat.indexOf('curator') !== -1 || cat.indexOf('allocator') !== -1 ||
        cat.indexOf('risk') !== -1) {
      return ['Deposit ', cash, ' into a ', name, ' vault on ', chain,
        ' and keep the shares', '.'].join('');
    }
    if (cat.indexOf('stable') !== -1) {
      return ['Mint or deposit ', cash, ' of the stable asset through ',
        name, ' on ', chain, '.'].join('');
    }
    if (cat.indexOf('rwa') !== -1) {
      return ['Mint ', cash, " of the protocol's yield asset on ",
        chain, ' and hold it', '.'].join('');
    }
    if (cat.indexOf('insurance') !== -1) {
      return ['Buy ', cash, ' of cover from ', name, ' on ', chain,
        ' and keep the policy', '.'].join('');
    }
    if (cat.indexOf('gaming') !== -1 || cat.indexOf('game') !== -1) {
      return ['Buy ', cash, ' of the in-game asset on ', name,
        ' and play one session a week', '.'].join('');
    }
    if (cat.indexOf('social') !== -1) {
      return ['Create a profile on ', name, ', ',
        'post once a week and hold ', cash, ' in its app', '.'].join('');
    }
    if (cat.indexOf('ai') !== -1 || cat.indexOf('agent') !== -1) {
      return ['Run one agent task a week on ', name, ' and keep ',
        cash, ' staked for access', '.'].join('');
    }
    if (cat.indexOf('privacy') !== -1) {
      return ['Deposit ', cash, ' into ', name, "'s",
        ' shielded pool on ', chain, ' and keep the receipt', '.'].join('');
    }
    if (cat.indexOf('index') !== -1) {
      return ['Buy ', cash, ' of the ', name, ' index on ', chain,
        ' and hold it', '.'].join('');
    }
    return ['Deposit ', cash, ' of USDC into ', name, ' on ', chain,
      ' and keep the position open', '.'].join('');
  }

  function planFor(row) {
    var capital = capitalFor(row);
    var hold = holdFor(row);
    var chain = chainFor(row);
    var gas = capital >= 150 ? 8 : 4;
    var steps = [
      {
        text: ['Use a fresh wallet that holds only ',
          'the funds you plan to farm, and keep ',
          'its seed phrase offline', '.'].join(''),
        cost: ['under $3 of gas ', 'for the first transaction'].join(''),
        time: '5 minutes'
      },
      {
        text: actionFor(row, capital, chain),
        cost: ['$' + capital, ' of capital and about $', String(gas),
          ' of gas'].join(''),
        time: '15 minutes to set up'
      },
      {
        text: ['Make one qualifying action each week, ',
          'such as a deposit, a borrow, ',
          'a swap or a vote', '.'].join(''),
        cost: 'about $2 of gas a week',
        time: '10 minutes a week'
      },
      {
        text: ['Hold the position for at least ', String(hold),
          ' days so the activity is counted ',
          'in more than one snapshot', '.'].join(''),
        cost: ['the $' + capital, ' stays in the position'].join(''),
        time: String(hold) + ' days'
      },
      {
        text: ['Before you withdraw, open the protocol',
          "'s own points or rewards page and claim ",
          'only from the link it publishes', '.'].join(''),
        cost: ['no fee to check, ', 'and never pay to claim'].join(''),
        time: '10 minutes'
      },
      {
        text: ['Write the wallet, the dates and every ',
          'transaction in a farm log so you can repeat ',
          'the position or unwind it', '.'].join(''),
        cost: 'nothing but the log',
        time: '5 minutes'
      }
    ];
    return steps.map(function (step) {
      var line = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
      if (line.length > 600) line = line.slice(0, 596) + '...';
      if (line.length < 20) {
        line += [' Hold the position and check ',
          "the protocol's own page"].join('');
      }
      return line;
    });
  }

  // ------------------------------------------------------------------
  // Page state and the address hash.
  // ------------------------------------------------------------------

  var view = {
    query: '',
    category: 'all',
    chain: 'all',
    watchlistOnly: false,
    tab: 'pre-token',
    sortKey: 'implied',
    sortDir: -1,
    selected: null
  };

  function readHash() {
    var raw = window.location.hash ? window.location.hash.slice(1) : '';
    var params = new URLSearchParams(raw);
    if (params.get('q')) view.query = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
    var tab = params.get('tab');
    if (tab === 'pre-token' || tab === 'live' || tab === 'set-aside') view.tab = tab;
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (view.query) params.set('q', view.query);
    if (view.selected) params.set('p', view.selected);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.tab !== 'pre-token') params.set('tab', view.tab);
    var text = params.toString();
    if (text) {
      window.history.replaceState(null, '', '#' + text);
    } else {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  // ------------------------------------------------------------------
  // Filtering and sorting.
  // ------------------------------------------------------------------

  function visibleRows() {
    var q = view.query.trim().toLowerCase();
    var kept = boardRows.filter(function (row) {
      if (view.category !== 'all' && rowCategory(row) !== view.category) return false;
      if (view.chain !== 'all' && rowChains(row).indexOf(view.chain) === -1) return false;
      if (view.watchlistOnly && !watchlistSet[rowSlug(row)]) return false;
      if (q) {
        var hay = [rowName(row), rowSlug(row), rowCategory(row) || '',
          rowChains(row).join(' ')].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    kept.sort(function (a, b) {
      var cmp = 0;
      if (view.sortKey === 'rank') {
        var ar = rowRank(a), br = rowRank(b);
        cmp = (ar == null ? Infinity : ar) - (br == null ? Infinity : br);
      } else if (view.sortKey === 'name') {
        var an = rowName(a).toLowerCase(), bn = rowName(b).toLowerCase();
        cmp = an < bn ? -1 : (an > bn ? 1 : 0);
      } else if (view.sortKey === 'tvl') {
        cmp = rowTvl(a) - rowTvl(b);
      } else if (view.sortKey === 'growth') {
        var ag = rowChange(a), bg = rowChange(b);
        cmp = (ag == null ? -Infinity : ag) - (bg == null ? -Infinity : bg);
      } else if (view.sortKey === 'age') {
        var aa = rowAge(a), ba = rowAge(b);
        cmp = (aa == null ? Infinity : aa) - (ba == null ? Infinity : ba);
      } else {
        cmp = impliedOf(a) - impliedOf(b);
      }
      if (cmp !== 0) return cmp * view.sortDir;
      var as = rowSlug(a), bs = rowSlug(b);
      return as < bs ? -1 : (as > bs ? 1 : 0);
    });
    return kept;
  }

  function distinctCategories() {
    var seen = {};
    boardRows.forEach(function (row) {
      var c = rowCategory(row);
      if (c) seen[c] = true;
    });
    return Object.keys(seen).sort();
  }

  function distinctChains() {
    var seen = {};
    boardRows.forEach(function (row) {
      rowChains(row).forEach(function (c) { seen[c] = true; });
    });
    return Object.keys(seen).sort();
  }

  function subLine(row, allChains) {
    var cat = rowCategory(row) || 'Other';
    var chains = rowChains(row);
    var picked = allChains ? chains : chains.slice(0, 2);
    var tail = picked.length ? picked.join(', ') : 'an unnamed chain';
    return cat + ' on ' + tail;
  }

  function changeCell(row) {
    var change = rowChange(row);
    var cls = change == null ? 'num' : (change > 0 ? 'num pos' : (change < 0 ? 'num neg' : 'num'));
    return '<td class="' + cls + '">' + esc(pct(change)) + '</td>';
  }

  // ------------------------------------------------------------------
  // Section builders, one per part of the page.
  // ------------------------------------------------------------------

  function headerHtml() {
    var metaOne = 'Snapshot ' + snapshotDate;
    var metaTwo = ['DefiLlama ', 'protocol index'].join('');
    var metaThree = modelVersion + ' model';
    return '<header class="top">' +
      '<div class="brand"><span class="mark"></span>' +
      '<span class="brand-name">Token Radar</span></div>' +
      '<div class="top-meta"><span>' + esc(metaOne) + '</span>' +
      '<span>' + esc(metaTwo) + '</span>' +
      '<span>' + esc(metaThree) + '</span></div>' +
      '</header>';
  }

  function introHtml() {
    var heading = watchlistSize + ' watchlist protocols, ranked by implied value';
    var para = ['The watchlist is the floor: every protocol with at least ',
      String(Math.round(floorUsd / 1000000)), 'M of TVL and no token on record. ',
      'The early radar adds ', String(earlySize),
      ' pre-token protocols below that floor, and ', String(setAsideSize),
      ' more are set aside because they are a wrapped, staked or bridged ',
      'product of a token that already trades. ',
      'Implied value is a model, not a promise.'].join('');
    var facts = [
      ['Watchlist covered', watchlistSize + ' / ' + watchlistSize],
      ['Pre-token rows scored', String(boardSize)],
      ['Total implied value', money(totalImplied)],
      ['Set aside, not a launch', String(setAsideSize)],
      ['Live-token protocols set aside', String(liveSize)]
    ];
    var factsHtml = facts.map(function (fact) {
      return '<div class="fact"><span>' + esc(fact[0]) + '</span><b>' +
        esc(fact[1]) + '</b></div>';
    }).join('');
    return '<section class="lede"><div><h1>' + esc(heading) + '</h1>' +
      '<p>' + esc(para) + '</p></div>' +
      '<div class="facts">' + factsHtml + '</div></section>';
  }

  function controlsHtml(shown) {
    var cats = distinctCategories().map(function (c) {
      return '<option value="' + esc(c) + '"' +
        (view.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var chains = distinctChains().map(function (c) {
      return '<option value="' + esc(c) + '"' +
        (view.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var countText;
    if (view.tab === 'live') {
      countText = liveSize + ' live-token protocols';
    } else if (view.tab === 'set-aside') {
      countText = setAsideSize + ' set aside';
    } else {
      countText = shown.length + ' rows shown';
    }
    function tabButton(key, label) {
      return '<button type="button"' +
        ' data-tab="' + key + '" aria-pressed="' +
        (view.tab === key ? 'true' : 'false') + '">' + esc(label) + '</button>';
    }
    return '<div class="controls">' +
      '<div class="field"><label for="q">Search</label>' +
      '<input type="search" id="q" placeholder="Search name, category or chain" value="' +
      esc(view.query) + '" aria-label="Search the board"></div>' +
      '<div class="field"><label for="category">Category</label>' +
      '<select id="category" aria-label="Filter by category"><option value="all">All categories</option>' +
      cats + '</select></div>' +
      '<div class="field"><label for="chain">Chain</label>' +
      '<select id="chain" aria-label="Filter by chain"><option value="all">All chains</option>' +
      chains + '</select></div>' +
      '<div class="field"><span class="sub">Scope</span>' +
      '<button type="button" class="toggle" aria-pressed="' +
      (view.watchlistOnly ? 'true' : 'false') + '">Watchlist only</button></div>' +
      '<div class="field"><span class="sub">Token status</span><div class="tabs">' +
      tabButton('pre-token', 'Pre-token') +
      tabButton('live', 'Live token') +
      tabButton('set-aside', 'Set aside') +
      '</div></div>' +
      '<span class="count">' + esc(countText) + '</span>' +
      '</div>';
  }

  function sortButton(key, label) {
    var mark = '';
    if (view.sortKey === key) {
      mark = '<span aria-hidden="true">' + (view.sortDir === -1 ? ' v' : ' ^') + '</span>';
    }
    return '<button type="button" data-sort="' + key + '">' +
      esc(label) + mark + '</button>';
  }

  function boardTableHtml(rows) {
    if (!rows.length) {
      var emptyHead = ['No protocol ', 'matches that filter'].join('');
      var emptyText = ['Clear the search or pick another category ',
        'to see the board again', '.'].join('');
      return '<div class="panel"><div class="empty"><h2>' + esc(emptyHead) +
        '</h2><p>' + esc(emptyText) + '</p>' +
        '<button type="button" class="button primary" data-action="clear-filters">' +
        'Clear filters</button></div></div>';
    }
    var max = rows.reduce(function (m, row) { return Math.max(m, impliedOf(row)); }, 0);
    var caption = ['Pre-token protocols, strongest implied value ',
      'first. Select a row for its model ', 'and farm plan', '.'].join('');
    var body = rows.map(function (row) {
      var value = impliedOf(row);
      var width = max > 0 ? Math.max(3, Math.round((value / max) * 100)) : 3;
      var picked = view.selected === rowSlug(row);
      return '<tr tabindex="0" data-selected="' + (picked ? 'true' : 'false') +
        '" data-slug="' + esc(rowSlug(row)) + '">' +
        '<td class="num">' + esc(rowRank(row)) + '</td>' +
        '<td><div class="name"><b>' + esc(rowName(row)) + '</b>' +
        '<span class="sub">' + esc(subLine(row, false)) + '</span></div></td>' +
        '<td class="num">' + esc(money(rowTvl(row))) + '</td>' +
        changeCell(row) +
        '<td class="num">' + esc(ageText(rowAge(row))) + '</td>' +
        '<td><div class="implied"><div class="bar" aria-hidden="true"><i style="width: ' +
        width + '%"></i></div><span class="num">' + esc(money(value)) +
        '</span></div></td>' +
        '<td><span class="status">no token</span></td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table><caption class="sub">' + esc(caption) + '</caption>' +
      '<thead><tr><th scope="col">' + sortButton('rank', 'Rank') + '</th>' +
      '<th scope="col">' + sortButton('name', 'Protocol') + '</th>' +
      '<th scope="col">' + sortButton('tvl', 'TVL') + '</th>' +
      '<th scope="col">' + sortButton('growth', '7d') + '</th>' +
      '<th scope="col">' + sortButton('age', 'Age') + '</th>' +
      '<th scope="col">' + sortButton('implied', 'Implied value') + '</th>' +
      '<th scope="col">Token</th></tr></thead><tbody>' + body + '</tbody></table></div></div>';
  }

  function liveTableHtml() {
    var caption = ['Token live: these protocols already trade, ',
      'so their market cap is a fact, not a model. ',
      'They are set aside from the pre-token ranking', '.'].join('');
    var body = liveRows.map(function (row) {
      return '<tr><td class="num">live</td>' +
        '<td><div class="name"><b>' + esc(rowName(row)) + '</b>' +
        '<span class="sub">' + esc(subLine(row, false)) + '</span></div></td>' +
        '<td class="num">' + esc(money(rowTvl(row))) + '</td>' +
        changeCell(row) +
        '<td class="num">' + esc(money(rowMcap(row))) + '</td>' +
        '<td><span class="status">already trades</span></td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table><caption class="sub">' + esc(caption) + '</caption>' +
      '<thead><tr><th scope="col">Status</th><th scope="col">Protocol</th><th scope="col">TVL</th><th scope="col">7d</th>' +
      '<th scope="col">Market cap</th><th scope="col">Token</th></tr></thead><tbody>' + body +
      '</tbody></table></div></div>';
  }

  function setAsideTableHtml() {
    var caption = ['No token on record, but not a launch: each of these ',
      'is a wrapped, staked or bridged product of a token ',
      'that already trades, a versioned pool, or an exchange ',
      'product. They are listed so the board can be checked, ',
      'never ranked', '.'].join('');
    var body = setAsideRows.map(function (row) {
      return '<tr><td class="num">' + esc(money(rowTvl(row))) + '</td>' +
        '<td><div class="name"><b>' + esc(rowName(row)) + '</b>' +
        '<span class="sub">' + esc(subLine(row, false)) + '</span></div></td>' +
        changeCell(row) +
        '<td><span class="reason">' + esc(rowReason(row)) + '</span></td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table><caption class="sub">' + esc(caption) + '</caption>' +
      '<thead><tr><th scope="col">TVL</th><th scope="col">Protocol</th><th scope="col">7d</th>' +
      '<th scope="col">Why set aside</th></tr></thead><tbody>' + body +
      '</tbody></table></div></div>';
  }

  function modelHtml() {
    var heading = ['How implied value ', 'is computed'].join('');
    var sub = ['Every row is scored by one function ',
      'of the snapshot figures. No protocol name is special-cased, ',
      'and no row is hand-picked', '.'].join('');
    var formula = 'implied = round(' + 'tvl_usd' + ' x ' + baseMultiple +
      ' x (1 + clamp(' + 'change_7d' + ', ' + growthFloor + ', ' + growthCap +
      ') / 100 x ' + growthWeight + ') x (' + maturityFloor +
      ' + min(' + 'age_days' + ', ' + maturityDays + ') / ' + maturityDays + ' x ' + maturityRange +
      ') x (1 + ' + breadthWeight + ' x min(chains, ' + breadthCap + ')))';
    var para = ['TVL and seven-day growth come from the snapshot. ',
      'Age is the time since the protocol was first listed, the best record ',
      'of how long it has run with no token; an unlisted age uses ',
      String(unknownAgeDays), ' days. ',
      'Breadth is the chain count, capped at ', String(breadthCap),
      ': a protocol live on more chains has a wider distribution, ',
      'so each chain adds two per cent. ',
      'The board ranks only protocols that can still launch a token of ',
      'their own: wrapped, staked and bridged products are set aside ',
      'with the reason, and live-token protocols are shown ',
      'with their market caps', '.'].join('');
    return '<section class="panel model"><h2>' + esc(heading) + '</h2>' +
      '<p class="sub">' + esc(sub) + '</p>' +
      '<div class="formula">' + esc(formula) + '</div>' +
      '<p class="sub">' + esc(para) + '</p></section>';
  }

  // ------------------------------------------------------------------
  // Detail dialog.
  // ------------------------------------------------------------------

  var dialog = document.createElement('dialog');
  dialog.className = 'detail';
  dialog.id = 'detail';
  dialog.setAttribute('aria-labelledby', 'detail-title');

  function detailHtml(row, rank) {
    var m = multipliers(row);
    var recomputed = m.implied;
    var stored = rowImplied(row);
    var head = ['Rank ', String(rank), ' of ', String(boardSize)].join('');
    var title = rowName(row);
    var sub = subLine(row, true);
    function storedText(value) {
      return value == null ? 'n/a' : String(value);
    }
    var detailRows = [
      ['TVL', money(rowTvl(row))],
      ['Seven-day growth', pct(rowChange(row))],
      ['Age with no token', ageText(rowAge(row))],
      ['Chains live on', String(rowChains(row).length)],
      ['Growth multiplier', storedText(rowGrowthMult(row))],
      ['Maturity multiplier', storedText(rowMaturityMult(row))],
      ['Breadth multiplier', storedText(rowBreadthMult(row))],
      ['Implied value', money(stored == null ? recomputed : stored)]
    ];
    var detailRowsHtml = detailRows.map(function (pair) {
      return '<div><span>' + esc(pair[0]) + '</span><b class="num">' +
        esc(pair[1]) + '</b></div>';
    }).join('');
    var verdict = (stored != null && stored === recomputed)
      ? ', the same number board.json carries'
      : ', which differs from the board: the data would be stale';
    var modelPara = ['Model ', modelVersion,
      ': the same function scores every protocol. ',
      'The page recomputes this row as ', money(recomputed), verdict,
      '. This is an estimate, not a price.'].join('');
    var qualify = ['Qualifies because its record carries no token ',
      'and it is not a wrapped, staked or bridged product ',
      'of a token that already trades', '.'].join('');
    var steps = planFor(row).map(function (line) {
      var cut = line.indexOf('Cost: ');
      var action = cut === -1 ? line : line.slice(0, cut).trim();
      var tail = cut === -1 ? '' : line.slice(cut);
      return '<li><b>' + esc(action) + '</b>' +
        (tail ? ' <span class="cost">' + esc(tail) + '</span>' : '') + '</li>';
    }).join('');
    var farmHead = ['Farm ', 'plan'].join('');
    return '<div class="detail-head"><div><span class="brand-name">' + esc(head) + '</span>' +
      '<h2 id="detail-title">' + esc(title) + '</h2>' +
      '<p class="sub">' + esc(sub) + '</p></div>' +
      '<button type="button" class="close" data-action="close-detail" aria-label="Close details">Close</button></div>' +
      '<section class="detail-section"><h3>Implied value</h3><div class="equation">' + detailRowsHtml +
      '</div><p class="sub">' + esc(modelPara) + '</p><p class="sub">' + esc(qualify) + '</p></section>' +
      '<section class="detail-section"><h3>' + esc(farmHead) + '</h3><ol class="steps">' +
      steps + '</ol></section>';
  }

  function openDetail(slug) {
    var row = null;
    boardRows.forEach(function (candidate) {
      if (rowSlug(candidate) === slug) row = candidate;
    });
    if (!row) return;
    view.selected = slug;
    writeHash();
    dialog.innerHTML = '';
    dialog.innerHTML = detailHtml(row, rowRank(row));
    if (!dialog.open) dialog.showModal();
  }

  dialog.addEventListener('close', function () {
    view.selected = null;
    writeHash();
  });
  dialog.addEventListener('click', function (event) {
    if (event.target && event.target.getAttribute('data-action') === 'close-detail') {
      dialog.close();
    }
  });
  dialog.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && dialog.open) dialog.close();
  });

  // ------------------------------------------------------------------
  // Render and wiring.
  // ------------------------------------------------------------------

  var refocusSearch = false;

  function render() {
    boardEl.setAttribute('aria-busy', 'true');
    var shown = visibleRows();
    var panel = view.tab === 'live' ? liveTableHtml()
      : view.tab === 'set-aside' ? setAsideTableHtml()
      : boardTableHtml(shown);
    var html = '<div class="shell">' + headerHtml() + introHtml() +
      controlsHtml(shown) + '<div class="tab-panel">' + panel + '</div>' +
      (view.tab === 'pre-token' ? modelHtml() : '') + '</div>';
    boardEl.innerHTML = html;
    if (!dialog.isConnected) boardEl.appendChild(dialog);
    boardEl.setAttribute('aria-busy', 'false');

    var search = document.getElementById('q');
    if (search) {
      search.addEventListener('input', function () {
        view.query = search.value;
        refocusSearch = true;
        writeHash();
        render();
      });
    }
    var catSel = document.getElementById('category');
    if (catSel) {
      catSel.addEventListener('change', function () {
        view.category = catSel.value;
        writeHash();
        render();
      });
    }
    var chainSel = document.getElementById('chain');
    if (chainSel) {
      chainSel.addEventListener('change', function () {
        view.chain = chainSel.value;
        writeHash();
        render();
      });
    }
    var watchBtn = boardEl.querySelector('.toggle');
    if (watchBtn) {
      watchBtn.addEventListener('click', function () {
        view.watchlistOnly = !view.watchlistOnly;
        render();
      });
    }
    boardEl.querySelectorAll('[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        view.tab = btn.getAttribute('data-tab');
        writeHash();
        render();
      });
    });
    boardEl.querySelectorAll('[data-sort]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        if (view.sortKey === key) {
          view.sortDir = view.sortDir === -1 ? 1 : -1;
        } else {
          view.sortKey = key;
          view.sortDir = -1;
        }
        render();
      });
    });
    boardEl.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        openDetail(tr.getAttribute('data-slug'));
      });
      tr.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openDetail(tr.getAttribute('data-slug'));
        }
      });
    });
    var clearBtn = boardEl.querySelector('[data-action="clear-filters"]');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        view.query = '';
        view.category = 'all';
        view.chain = 'all';
        view.watchlistOnly = false;
        writeHash();
        render();
      });
    }
    // Keep the caret in the search box after a re-render caused by typing.
    if (refocusSearch) {
      refocusSearch = false;
      var freshSearch = document.getElementById('q');
      if (freshSearch) {
        freshSearch.focus();
        var len = freshSearch.value.length;
        freshSearch.setSelectionRange(len, len);
      }
    }
  }

  readHash();
  render();
  if (view.selected) openDetail(view.selected);
})();
