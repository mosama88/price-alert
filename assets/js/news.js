// أخبار الأسهم: تصنيف حسب الأهمية المحتملة + ترجمة عربية
(function () {
    'use strict';

    var API = 'https://falling-wildflower-192ebid-ask.osamaanit.workers.dev';
    var MAX_SYMS = 15;
    var DAYS_BACK = 4;
    var MAX_ITEMS = 30;
    var MIN_SCORE = 25;

    var $ = function (id) { return document.getElementById(id); };
    var form = $('nw_f'), inSymbol = $('nw_sym_input');
    var secBtn = $('sec_load_btn'), secMsg = $('sec_msg'), secList = $('sec_list');
    var addBtn = $('nw_add_btn'), symbolsTable = $('nw_syms_table'), countEl = $('nw_count');
    var btn = $('nw_btn'), msg = $('nw_msg'), list = $('nw_list');
    var watchlist = [];

    // الأوزان تقديرية لمدى جوهرية نوع الحدث، وليست توقعًا لحجم حركة السعر.
    // [التصنيف، الوزن، الاتجاه الافتراضي، نمط الكلمات]
    var RULES = [
        ['إفلاس / شطب / خطر الاستمرارية', 92, -1,
            /\b(bankruptcy|chapter 7|chapter 11|delist(?:ed|ing)?|going concern|default(?:s|ed)?|restructur(?:e|ing)|insolvenc\w*)\b/i],
        ['نتائج أو قرار FDA / تجارب سريرية', 88, 0,
            /\b(fda|pdufa|phase\s*(?:1|2|3|i{1,3})\b|clinical trial|top[- ]line data|primary endpoint|trial results|biologics license|nda approval|drug approval)\b/i],
        ['استحواذ / اندماج / عرض شراء', 82, 0,
            /\b(acquir\w*|acquisition|merger|merg\w*|buyout|takeover|tender offer|take private|go[- ]private)\b/i],
        ['تحقيق / قضية جوهرية', 78, -1,
            /\b(fraud|sec (?:probe|investigat\w*|charges)|investigat\w*|subpoena|class action|lawsuit|sues|sued|antitrust|short[- ]seller report| doj probe)\b/i],
        ['طرح أسهم / تخفيف ملكية', 76, -1,
            /\b((?:public|secondary|direct|registered|at[- ]the[- ]market) offering|share sale|dilut\w*|convertible notes|private placement|equity raise|atm offering|reverse (?:stock )?split)\b/i],
        ['توقعات الشركة / تحذير أرباح', 75, 0,
            /\b(guidance|outlook|forecasts?|profit warning|revenue warning|withdraws guidance|withdrawal of guidance)\b/i],
        ['نتائج أعمال / أرباح', 72, 0,
            /\b(earnings|quarterly results|q[1-4] results|results for the quarter|revenue|eps|profit|net income|loss per share|same[- ]store sales|deliveries)\b/i],
        ['استدعاء / إيقاف / اختراق أو تعطل', 70, -1,
            /\b(recall\w*|trading halt|halted|outage|data breach|cyberattack|hack\w*|production stoppage|factory shutdown)\b/i],
        ['تنظيمات / رسوم / حظر تصدير', 66, -1,
            /\b(tariffs?|export (?:ban|curb|control)s?|sanctions?|regulatory action|regulator(?:s|y)|license suspension|import ban|government ban)\b/i],
        ['عقد / طلبية / اتفاق تجاري', 58, 1,
            /\b(contract|partnership|partners with|agreement|deal|order from|purchase order|award(?:ed)? contract|collaborat\w*|supply agreement)\b/i],
        ['إطلاق منتج / توسع تشغيلي', 48, 1,
            /\b(product launch|launches new|unveils|rolls out|commercial launch|expansion|opens new|production begins)\b/i],
        ['تغيير الإدارة التنفيذية', 46, 0,
            /\b(ceo|cfo|chief executive|chief financial officer)\b.{0,100}\b(resign\w*|steps? down|appoint\w*|replac\w*|fired|oust\w*|retir\w*)\b/i],
        ['تغيير تقييم / سعر مستهدف', 36, 0,
            /\b(upgrad\w*|downgrad\w*|price target|initiates? coverage|outperform|underperform|overweight|underweight)\b/i],
        ['إعادة شراء / توزيعات', 34, 1,
            /\b(buyback|repurchase|dividend|special dividend|share repurchase)\b/i],
        ['تقسيم الأسهم', 26, 0,
            /\b(stock split|share split|forward split)\b/i]
    ];

    var UP = /\b(beats?|tops|surges?|soars?|jumps?|rall(?:y|ies|ied)|raises?|raised|approv\w+|wins?|record(?:ed)?|exceeds?|strong demand|expands?|increases?|growth)\b/i;
    var DOWN = /\b(misses?|missed|plung\w*|sinks?|sink|tumbles?|slumps?|falls?|drops?|cuts?|lower(?:s|ed)?|downgrad\w*|reject\w*|fails?|failure|warn\w*|delays?|withdraw\w*|recall\w*|fraud|bankruptcy|dilut\w*)\b/i;
    var FLUFF = /(\b\d+ (\w+ )?stocks?\b|stocks? to (buy|watch|sell)|should you|is it (time|too late)|here'?s why|better buy|prediction|motley fool|if you (had )?invested|millionaire)/i;

    function store(k, v) {
        try {
            if (v === undefined) return localStorage.getItem(k);
            localStorage.setItem(k, v);
        } catch (e) { }
        return null;
    }

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined && text !== null) n.textContent = text;
        return n;
    }

    function getJSON(path, params) {
        var q = new URLSearchParams(params || {});
        return fetch(API + path + (q.toString() ? '?' + q.toString() : ''), {
            cache: 'no-store',
            signal: AbortSignal.timeout(12000)
        }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (data) {
                if (!r.ok || data.ok === false) {
                    throw new Error(data.error || ('Worker HTTP ' + r.status));
                }
                return data;
            });
        });
    }

    var trCache = {};
    function translate(text) {
        if (!text) return Promise.resolve({ text: '', ok: true });
        if (trCache[text]) return Promise.resolve(trCache[text]);
        var url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ar&dt=t&q=' + encodeURIComponent(text);
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('translation');
            return r.json();
        }).then(function (d) {
            var out = { text: d[0].map(function (p) { return p[0]; }).join(''), ok: true };
            trCache[text] = out;
            return out;
        }).catch(function () {
            return { text: text, ok: false };
        });
    }


    function escapeRegExp(s) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function mentions(text, sym, name) {
        var source = text || '';
        if (new RegExp('(^|[^A-Za-z0-9])' + escapeRegExp(sym) + '($|[^A-Za-z0-9])', 'i').test(source)) return true;
        if (!name) return false;
        var lower = source.toLowerCase();
        var full = name.toLowerCase().trim();
        if (full.length > 3 && lower.indexOf(full) >= 0) return true;
        var words = full.split(/\s+/).filter(function (w) {
            return w.length > 3 && !/^(the|inc|corp|group|holdings?)$/.test(w);
        });
        return words.some(function (w) { return lower.indexOf(w) >= 0; });
    }

    function directionFor(text, fallback) {
        var up = UP.test(text || '');
        var down = DOWN.test(text || '');
        if (up && down) return 0; // الخبر يحمل إشارات متضاربة
        if (up) return 1;
        if (down) return -1;
        return fallback || 0;
    }

    function analyze(news, sym, name, now) {
        var head = news.headline || '';
        var body = news.summary || '';
        var fullText = head + ' ' + body;
        var matches = [];

        RULES.forEach(function (rule) {
            var inHead = rule[3].test(head);
            var inBody = !inHead && rule[3].test(body);
            if (inHead || inBody) {
                matches.push({
                    tag: rule[0],
                    weight: rule[1] * (inHead ? 1 : 0.78),
                    direction: rule[2],
                    inHead: inHead
                });
            }
        });

        if (!matches.length) return { score: 0, tags: [], dir: 0, relevance: 'غير محددة', ageHours: 999 };
        matches.sort(function (a, b) { return b.weight - a.weight; });

        var base = matches[0].weight;
        var secondary = matches.slice(1).reduce(function (sum, item) { return sum + item.weight * 0.10; }, 0);
        var ageHours = Math.max(0, (now - Number(news.datetime || now)) / 3600);
        var recencyFactor = 0.58 + 0.42 * Math.exp(-ageHours / 96);

        var headMatch = mentions(head, sym, name);
        var bodyMatch = !headMatch && mentions(body, sym, name);
        // Finnhub يعيد أخبار الشركة حسب الرمز؛ غياب الاسم من العنوان لا يلغي صلة الخبر.
        var relevanceFactor = headMatch ? 1 : bodyMatch ? 0.94 : 0.84;
        var score = Math.min(100, Math.round((base + secondary) * recencyFactor * relevanceFactor));
        if (FLUFF.test(head)) score = Math.round(score * 0.35);

        return {
            score: score,
            tags: matches.slice(0, 2).map(function (m) { return m.tag; }),
            dir: directionFor(fullText, matches[0].direction),
            relevance: headMatch ? 'واضحة في العنوان' : bodyMatch ? 'مذكورة في التفاصيل' : 'ضمن أخبار الشركة',
            ageHours: ageHours
        };
    }

    function dateStr(d) { return d.toISOString().slice(0, 10); }

    function loadSymbol(sym) {
        var to = new Date();
        var from = new Date(to.getTime() - DAYS_BACK * 864e5);
        return getJSON('/api/news-stock', {
            symbol: sym,
            from: dateStr(from),
            to: dateStr(to)
        }).then(function (payload) {
            var quote = payload.quote || {};
            var move = Number.isFinite(Number(quote.dp)) ? Number(quote.dp) : null;
            var profile = payload.profile || {};
            var company = (profile.name || '').replace(/[,.]?\s+(inc|corp|corporation|co|company|ltd|plc|holdings?|group|motor)\b\.?/gi, '').trim();
            store('nw_name_' + sym, company);
            var now = Date.now() / 1000;
            return (payload.news || []).map(function (item) {
                var analysis = analyze(item, sym, company, now);
                return {
                    syms: [sym],
                    moves: [move],
                    headline: item.headline || '',
                    summary: item.summary || '',
                    url: item.url,
                    source: item.source || 'Finnhub',
                    time: item.datetime,
                    score: analysis.score,
                    tags: analysis.tags,
                    dir: analysis.dir,
                    relevance: analysis.relevance,
                    ageHours: analysis.ageHours
                };
            });
        });
    }

    function dedupe(items) {
        var out = [];
        items.forEach(function (item) {
            var words = new Set(item.headline.toLowerCase().match(/[a-z0-9]{3,}/g) || []);
            var twin = out.find(function (other) {
                var common = 0;
                words.forEach(function (w) { if (other.words.has(w)) common++; });
                var union = words.size + other.words.size - common;
                var sameStory = common / Math.max(1, union) > 0.60;
                var closeInTime = Math.abs(Number(item.time || 0) - Number(other.time || 0)) < 72 * 3600;
                return sameStory && closeInTime;
            });
            if (!twin) {
                item.words = words;
                out.push(item);
            } else {
                if (twin.syms.indexOf(item.syms[0]) < 0) {
                    twin.syms.push(item.syms[0]);
                    twin.moves.push(item.moves[0]);
                }
            }
        });
        return out;
    }

    function injectStyle() {
        var s = el('style');
        s.textContent =
            '.nw-card{border:1px solid rgba(128,128,128,.3);border-radius:12px;padding:14px 16px;margin-top:12px;border-inline-start-width:5px}' +
            '.nw-card.high{border-inline-start-color:#ef4444}.nw-card.mid{border-inline-start-color:#f59e0b}.nw-card.low{border-inline-start-color:#6b7280}' +
            '.nw-meta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:.85rem}' +
            '.nw-chip{border:1px solid rgba(128,128,128,.4);border-radius:99px;padding:2px 10px}' +
            '.nw-up{color:#16a34a}.nw-down{color:#ef4444}.nw-neutral{color:inherit}' +
            '.nw-card h3{margin:9px 0 5px;font-size:1.05rem;line-height:1.8}' +
            '.nw-card p{margin:5px 0;line-height:1.9;opacity:.9}' +
            '.nw-card a{font-size:.88rem}.nw-reason{font-size:.84rem;opacity:.78;margin:7px 0}' +
            '.nw-score{font-weight:700}.nw-disclaimer{font-size:.82rem;opacity:.75}';
        document.head.appendChild(s);
    }

    function ageLabel(hours) {
        if (!Number.isFinite(hours) || hours < 0) return 'وقت النشر غير متاح';
        if (hours < 1) return 'منذ أقل من ساعة';
        if (hours < 24) return 'منذ ' + Math.floor(hours) + ' ساعة';
        var days = Math.floor(hours / 24);
        return 'منذ ' + days + (days === 1 ? ' يوم' : ' أيام');
    }

    function card(item) {
        var level = item.score >= 65 ? ['high', 'تأثير محتمل مرتفع'] :
            item.score >= 42 ? ['mid', 'تأثير محتمل متوسط'] : ['low', 'تأثير محتمل محدود'];
        var c = el('article', 'nw-card ' + level[0]);
        var meta = el('div', 'nw-meta');

        item.syms.forEach(function (sym, i) {
            var move = item.moves[i];
            var chip = el('span', 'nw-chip ' + (move > 0 ? 'nw-up' : move < 0 ? 'nw-down' : ''));
            chip.dir = 'ltr';
            chip.textContent = sym + (move === null ? '' : ' ' + (move > 0 ? '+' : '') + move.toFixed(2) + '%');
            meta.appendChild(chip);
        });

        meta.appendChild(el('strong', 'nw-score', level[1] + ' (' + item.score + '/100)'));
        var directionClass = item.dir > 0 ? 'nw-up' : item.dir < 0 ? 'nw-down' : 'nw-neutral';
        var directionText = item.dir > 0 ? '▲ إشارة إيجابية' : item.dir < 0 ? '▼ إشارة سلبية' : '● الاتجاه غير محسوم';
        meta.appendChild(el('span', directionClass, directionText));
        item.tags.forEach(function (tag) { meta.appendChild(el('span', 'nw-chip', tag)); });
        c.appendChild(meta);

        var title = el('h3', '', item.ar.title.text);
        var summary = el('p', '', item.ar.summary.text);
        if (!item.ar.title.ok) title.dir = 'ltr';
        if (!item.ar.summary.ok) summary.dir = 'ltr';
        c.appendChild(title);
        if (item.ar.summary.text) c.appendChild(summary);

        c.appendChild(el('div', 'nw-reason',
            'سبب الترتيب: ' + (item.tags[0] || 'حدث متعلق بالشركة') +
            ' • الارتباط بالسهم: ' + item.relevance +
            ' • ' + ageLabel(item.ageHours)));

        var foot = el('div', 'nw-meta');
        var timeText = item.time ? new Date(item.time * 1000).toLocaleString('ar-EG', {
            timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short'
        }) : 'وقت النشر غير متاح';
        foot.appendChild(el('span', '', (item.source || 'المصدر غير محدد') + ' • ' + timeText));
        if (/^https?:\/\//i.test(item.url || '')) {
            var a = el('a', '', 'الخبر الأصلي ↗');
            a.href = item.url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            foot.appendChild(a);
        }
        c.appendChild(foot);
        return c;
    }

    function translateAll(items, start) {
        var batch = items.slice(start, start + 4);
        if (!batch.length) return Promise.resolve(items);
        return Promise.all(batch.map(function (item) {
            var summary = item.summary === item.headline ? '' : item.summary;
            if (summary.length > 420) summary = summary.slice(0, 420).replace(/\s+\S*$/, '') + '…';
            return Promise.all([translate(item.headline), translate(summary)]).then(function (result) {
                item.ar = { title: result[0], summary: result[1] };
            });
        })).then(function () { return translateAll(items, start + 4); });
    }

    function parseSymbols(raw) {
        return Array.from(new Set(String(raw || '').toUpperCase().split(/[\s,،;]+/).map(function (sym) {
            return sym.trim();
        }).filter(function (sym) {
            return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym);
        }))).slice(0, MAX_SYMS);
    }

    function saveWatchlist() {
        store('nw_syms', watchlist.join(', '));
    }

    function renderWatchlist() {
        if (!symbolsTable) return;
        symbolsTable.textContent = '';
        if (!watchlist.length) {
            var emptyRow = el('tr', '');
            var emptyCell = el('td', 'news-table-empty', 'لسه مفيش أسهم. اكتب رمز واضغط Add.');
            emptyCell.colSpan = 2;
            emptyRow.appendChild(emptyCell);
            symbolsTable.appendChild(emptyRow);
        } else {
            watchlist.forEach(function (sym) {
                var row = el('tr', '');
                var symbolCell = el('td', 'news-symbol-cell', sym);
                symbolCell.dir = 'ltr';
                var actionCell = el('td', 'news-action-cell');
                var remove = el('button', 'news-remove-btn', 'حذف');
                remove.type = 'button';
                remove.setAttribute('data-remove-symbol', sym);
                remove.setAttribute('aria-label', 'حذف ' + sym + ' من قائمة الأسهم');
                actionCell.appendChild(remove);
                row.appendChild(symbolCell);
                row.appendChild(actionCell);
                symbolsTable.appendChild(row);
            });
        }
        if (countEl) countEl.textContent = watchlist.length + ' / ' + MAX_SYMS;
        if (btn) btn.disabled = watchlist.length === 0;
    }

    function addSymbol() {
        var sym = (inSymbol.value || '').trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) {
            msg.textContent = 'اكتب رمز سهم صحيح بالإنجليزية، مثل AAPL أو BRK.B.';
            inSymbol.focus();
            return;
        }
        if (watchlist.indexOf(sym) >= 0) {
            msg.textContent = sym + ' موجود بالفعل في قائمة الأسهم.';
            inSymbol.select();
            return;
        }
        if (watchlist.length >= MAX_SYMS) {
            msg.textContent = 'وصلت للحد الأقصى: ' + MAX_SYMS + ' سهم.';
            return;
        }
        watchlist.push(sym);
        saveWatchlist();
        renderWatchlist();
        inSymbol.value = '';
        inSymbol.focus();
        msg.textContent = 'تمت إضافة ' + sym + ' إلى قائمة الأسهم.';
    }

    function mapInBatches(items, size, mapper) {
        var out = [];
        var index = 0;
        function next() {
            var batch = items.slice(index, index + size);
            index += size;
            if (!batch.length) return Promise.resolve(out);
            return Promise.all(batch.map(mapper)).then(function (results) {
                out = out.concat(results);
                return next();
            });
        }
        return next();
    }

    function run(event) {
        event.preventDefault();
        var symbols = watchlist.slice();
        if (!symbols.length) { msg.textContent = 'أضف سهمًا واحدًا على الأقل إلى الجدول أولًا.'; return; }

        saveWatchlist();
        btn.disabled = true;
        list.textContent = '';
        msg.textContent = 'بجيب الأخبار من Cloudflare Worker وبقيّم أهميتها...';

        var errors = [];
        mapInBatches(symbols, 3, function (sym) {
            return loadSymbol(sym).catch(function (error) {
                errors.push(sym + ': ' + (error instanceof TypeError ? 'مشكلة في الاتصال' : error.message));
                return [];
            });
        }).then(function (groups) {
            var all = [].concat.apply([], groups)
                .filter(function (item) { return item.score >= MIN_SCORE && item.headline; })
                .sort(function (a, b) { return b.score - a.score || b.time - a.time; });
            var top = dedupe(all).slice(0, MAX_ITEMS);
            if (top.length) msg.textContent = 'لقيت ' + top.length + ' خبر مهم؛ بترجم العناوين والتفاصيل للعربي...';
            return translateAll(top, 0);
        }).then(function (items) {
            items.forEach(function (item) { list.appendChild(card(item)); });
            var note = items.length
                ? 'تم عرض أهم ' + items.length + ' خبر حسب درجة التأثير المحتمل. حركة السعر الحالية للعرض فقط ولا تدخل في الترتيب.'
                : errors.length ? 'لم أتمكن من جلب الأخبار لبعض الأسهم.'
                    : 'لم أجد أخبارًا تجاوزت حد الأهمية خلال آخر ' + DAYS_BACK + ' أيام.';
            if (items.some(function (item) { return !item.ar.title.ok || !item.ar.summary.ok; })) {
                note += ' بعض الترجمات لم تكتمل، لذلك قد يظهر جزء من الخبر بالإنجليزية.';
            }
            if (errors.length) note += ' | ' + errors.join(' | ');
            msg.textContent = note;
        }).catch(function (error) {
            msg.textContent = 'حصل خطأ أثناء تحميل الأخبار: ' + error.message;
        }).then(function () {
            btn.disabled = watchlist.length === 0;
        });
    }

    function loadSecFilings() {
        if (!watchlist.length) {
            if (secMsg) secMsg.textContent = 'أضف الأسهم لقائمة المتابعة أولًا.';
            return;
        }
        if (!secBtn || !secList || !secMsg) return;
        secBtn.disabled = true;
        secList.textContent = '';
        secMsg.textContent = 'جاري جلب الإفصاحات الرسمية من SEC...';
        var errors = [];
        mapInBatches(watchlist.slice(), 3, function (sym) {
            return getJSON('/api/sec-filings', { symbol: sym }).catch(function (err) {
                errors.push(sym + ': ' + err.message);
                return null;
            });
        }).then(function (results) {
            var total = 0;
            results.forEach(function (payload) {
                if (!payload || !Array.isArray(payload.filings)) return;
                payload.filings.forEach(function (filing) {
                    total++;
                    var card = el('article', 'news-filing-card');
                    var main = el('div', 'news-filing-main');
                    main.appendChild(el('strong', '', payload.symbol + ' — ' + (filing.label || filing.form || 'إفصاح رسمي')));
                    main.appendChild(el('span', 'news-filing-meta', (filing.form || '') + ' • تاريخ الإيداع: ' + (filing.filingDate || 'غير متاح')));
                    card.appendChild(main);
                    if (/^https:\/\//i.test(filing.url || '')) {
                        var link = el('a', '', 'فتح الإفصاح الأصلي ↗');
                        link.href = filing.url;
                        link.target = '_blank';
                        link.rel = 'noopener noreferrer';
                        card.appendChild(link);
                    }
                    secList.appendChild(card);
                });
            });
            if (!total) secMsg.textContent = errors.length
                ? 'تعذر تحميل بعض الإفصاحات: ' + errors.join(' | ')
                : 'لم يتم العثور على إفصاحات من الأنواع المحددة خلال آخر 180 يومًا للأسهم المختارة.';
            else secMsg.textContent = 'تم العثور على ' + total + ' إفصاح رسمي من SEC EDGAR.' + (errors.length ? ' • أخطاء: ' + errors.join(' | ') : '');
        }).catch(function (err) {
            secMsg.textContent = 'تعذر تحميل إفصاحات SEC: ' + err.message;
        }).then(function () {
            secBtn.disabled = false;
        });
    }

    if (!form || !inSymbol || !addBtn || !symbolsTable || !btn || !msg || !list) return;
    injectStyle();
    // Remove any old browser-stored Finnhub token from the previous UI version.
    try { localStorage.removeItem('nw_key'); } catch (e) { }
    var savedSymbols = store('nw_syms');
    watchlist = parseSymbols(savedSymbols === null ? 'AAPL, TSLA, NVDA, AMD, F' : savedSymbols);
    renderWatchlist();

    addBtn.addEventListener('click', addSymbol);
    inSymbol.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            addSymbol();
        }
    });
    symbolsTable.addEventListener('click', function (event) {
        var remove = event.target.closest('[data-remove-symbol]');
        if (!remove) return;
        var sym = remove.getAttribute('data-remove-symbol');
        watchlist = watchlist.filter(function (item) { return item !== sym; });
        saveWatchlist();
        renderWatchlist();
        msg.textContent = 'تم حذف ' + sym + ' من قائمة الأسهم.';
    });
    form.addEventListener('submit', run);
    if (secBtn) secBtn.addEventListener('click', loadSecFilings);
})();
