// ---- Time periods ----------------------------------------------------------
// The dropdown's periods come from the sheet itself, so nothing here changes when
// a period is added. The "Periods" tab lists them, one row each, in dropdown order:
//   label | gid | start | end | enabled | default
// gid is the period tab's id (from its link); start / end (YYYY-MM-DD, end inclusive)
// drive the black "today" marker; enabled = FALSE hides a row; default = TRUE picks
// the period the page opens on (else the one containing today, else the first).
// Every tab, the Periods tab included, must be published (File > Share > Publish to web).
const SHEET_PUB = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQqySoKDQNoFqxTKAh43KPaAP_IpuYkA2zUzA3xCiWpXl3EWi2HnJaMMXZF3xsLeW7OuV05hoSRix9r";
const PERIODS_GID = '1542327712';
const csvOfGid = gid => SHEET_PUB + "/pub?gid=" + gid + "&single=true&output=csv";
const csvOf = p => csvOfGid(p.gid);
let PERIODS = [];
let SHEET = null;          // the period on show: { period, gid, start, end }

// ---- Descriptions (one-liners) ---------------------------------------------
// Kept once, in the "Why What How" tab of the EXP.CODEX Brand Matrix, not in each
// period tab. Rows are matched by id (same codes as CONTROL), else by name when the
// name is unique there, else the period tab's own oneliner column is used, if any.
const PROFILES_CSV = "https://docs.google.com/spreadsheets/d/e/2PACX-1vRzsIelqtlju7awOilIha5gs0E-EuMlaZVM3FYnuxxMy4YvXCg_VAvPn4un-HAhhHetPNbMSQbxG8Uc/pub?gid=1058375346&single=true&output=csv";
const profiles = { byId: new Map(), byName: new Map() };
d3.csv(PROFILES_CSV, function(error, rows) {
    if (error || !rows) { return; }     // descriptions are optional: the wheel works without them
    const nameCount = new Map();
    rows.forEach(r => { const n = (r.name || '').trim(); nameCount.set(n, (nameCount.get(n) || 0) + 1); });
    rows.forEach(r => {
        const id = (r.id || '').trim(), n = (r.name || '').trim();
        if (id) { profiles.byId.set(id, r); }
        if (n && nameCount.get(n) === 1) { profiles.byName.set(n, r); }
    });
});
const profileOf = d => profiles.byId.get(d.data.workcode) || profiles.byName.get((d.data.name || '').trim()) || null;
const onelinerOf = d => {
    const p = profileOf(d);
    return ((p && p.oneliner) || d.data['one-liner'] || '').trim();
};


// ---- Modes and the sheet columns each one reads ------------------------
// If a column is renamed in the sheet, change it here only.
const MODES = {
    cost: {
        label: 'Expenses',
        pct: 'costPercentage',        // share of parent
        target: 'costBudget (K HKD)', // plan, and the segment's size
        targetLabel: 'approved',
        actual: 'costActual (K HKD)',   // spent so far
        overColor: '#E4572E'            // over budget = warning
    },
    revenue: {
        label: 'Income',
        pct: 'revPercentage',
        target: 'revenueBudget (K HKD)',   // plan, and the segment's size
        targetLabel: 'target',
        actual: 'revenueActual (K HKD)',
        overColor: '#E0B000'            // above target = celebrate
    }
};
const urlMode = new URLSearchParams(window.location.search).get('mode');
let mode = MODES[urlMode] ? urlMode : 'cost';
let root = null;          // d3 hierarchy, kept so it can be re-sized on mode change
let currentFocus = null;  // the segment currently zoomed into

// ---- Helpers -------------------------------------------------------------
// Sheet numbers may arrive as "10,000" or blank.
const toNumber = v => {
    const n = parseFloat(String(v == null ? '' : v).replace(/,/g, ''));
    return isNaN(n) ? null : n;
};
const fmt = n => (n == null ? '-' : d3.format(',')(Math.round(n)));
const ownSize = d => (d[mode] && d[mode].size) || 0;
// A segment's size is its budget (approved cost, or revenue target). Parents carry
// budgets too, and d3 adds a parent's own value to its children's total, which would
// count it twice. So a row's own budget counts only when nothing underneath it has
// one (leaves, or rows not yet broken down); otherwise it is the sum of its children.
const subtreeSize = (d, memo) => {
    if (memo.has(d)) { return memo.get(d); }
    const kids = (d.children || []).reduce((a, c) => a + subtreeSize(c, memo), 0);
    const v = kids > 0 ? kids : ownSize(d);
    memo.set(d, v);
    return v;
};
let sizeMemo = new Map();
const sizeOf = d => {
    const kids = (d.children || []).reduce((a, c) => a + subtreeSize(c, sizeMemo), 0);
    return kids > 0 ? 0 : ownSize(d);
};
const pctOf = d => d.data[mode].pct;
const targetOf = d => d.data[mode].target;
const actualOf = d => (d.agg ? d.agg[mode] : null);   // own actual, or children's sum
const ratioOf = d => {
    const t = targetOf(d), a = actualOf(d);
    return (t && t > 0 && a != null) ? a / t : null;
};
// ---- Profitability (independent of Budget/Revenue view) -------------------
// Uses actuals when they exist, otherwise the plan (approved budget / revenue target).
const finOf = d => {
    const ra = d.agg ? d.agg.revenue : null, ca = d.agg ? d.agg.cost : null;
    const useActual = ra != null || ca != null;
    const rev = useActual ? (ra || 0) : (d.data.revenue.target || 0);
    const cost = useActual ? (ca || 0) : (d.data.cost.target || 0);
    return { rev: rev, cost: cost, basis: useActual ? 'actual' : 'plan' };
};
// Operating margin = (revenue - cost) / revenue; cost cover = revenue / cost.
const marginOf = f => (f.rev > 0 ? (f.rev - f.cost) / f.rev : null);
// Margin is only shown when BOTH actual revenue and actual cost exist for the row
// (its own or summed from children). Plan figures never produce a margin.
const hasActualMargin = d => !!(d.agg && d.agg.revenue != null && d.agg.cost != null);
const coverOf = f => (f.cost > 0 ? f.rev / f.cost : null);
// Colour status is automatic; the sheet's status column is no longer used.
//   actual revenue > 0 and > actual cost          -> cashflow+  (blue, profit making)
//   actual revenue > 0, or type is Team           -> operating  (black)
//   no revenue yet                                -> cost centre (red)
// So a Team is at least operating, and cashflow+ once it earns more than it spends.
// Revenue and cost are the row's own actual, or the sum of its children's.
const statusOf = d => {
    const rev = (d.agg && d.agg.revenue) || 0;
    const cost = (d.agg && d.agg.cost) || 0;
    if (rev > 0 && rev > cost) { return 'cashflow+'; }
    if (rev > 0 || (d.data.type || '').toLowerCase() === 'team') { return 'operating'; }
    return 'cost centre';
};
const colorOf = d => colors[statusOf(d)] || '#ccc';

const depthOpacity = d => {
    const w = d.data.workcode;
    return w ? 1 - ((w.match(/-/g) || []).length) / 9 : 1;
};
const titleText = d => {
    const r = ratioOf(d);
    return d.data.name + ' | ' + (pctOf(d) || '-') + '% of ' + (d.data.parentcode || 'EXP.')
        + ' | ' + MODES[mode].label + ' actual / ' + MODES[mode].targetLabel + ': '
        + fmt(actualOf(d)) + ' / ' + fmt(targetOf(d)) + ' K HKD'
        + (r == null ? '' : ' (' + Math.round(r * 100) + '%)')
        + (function() { const m = hasActualMargin(d) ? marginOf(finOf(d)) : null; return m == null ? '' : ' | margin ' + (m >= 0 ? '+' : '') + Math.round(m * 100) + '%'; })();
};

// ---- Layout --------------------------------------------------------------
let width, height, maxRadius;
const measure = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    maxRadius = (Math.min(width, height) / 2) - 5;
};
measure();

const x = d3.scaleLinear()
    .range([0, 2 * Math.PI])
    .clamp(true);

const y = d3.scaleSqrt()
    .range([maxRadius * .1, maxRadius]);

const colors = {
    "cost centre": "#F2ACA4",
    "operating": "#323232",
    "cashflow+": "#002FA7",
};

const partition = d3.partition();

const arc = d3.arc()
    .startAngle(d => x(d.x0))
    .endAngle(d => x(d.x1))
    .innerRadius(d => Math.max(0, y(d.y0)))
    .outerRadius(d => Math.max(0, y(d.y1)));

// Actual-vs-target band along the outer edge of each segment.
// g = { x0, x1, y0, y1, frac } where frac is the share of the band to fill.
const bandWidth = g => Math.min(5, Math.max(0, (y(g.y1) - y(g.y0)) * 0.18));
const bandArc = d3.arc()
    .startAngle(g => x(g.x0))
    .endAngle(g => x(g.x0 + (g.x1 - g.x0) * g.frac))
    .innerRadius(g => Math.max(0, y(g.y1) - 1 - bandWidth(g)))
    .outerRadius(g => Math.max(0, y(g.y1) - 1));

const trackGeom = d => ({ x0: d.x0, x1: d.x1, y0: d.y0, y1: d.y1, frac: targetOf(d) > 0 ? 1 : 0 });
const progressGeom = d => {
    const r = ratioOf(d);
    return { x0: d.x0, x1: d.x1, y0: d.y0, y1: d.y1, frac: r == null ? 0 : Math.min(r, 1) };
};
const progressColor = d => (ratioOf(d) > 1 ? MODES[mode].overColor : '#fff');

// ---- Today marker ----------------------------------------------------------
// Share of the period that has passed (0..1). The black line sits at this share of
// every band, so spend/revenue past the line = ahead of the calendar, short of it = behind.
const elapsed = () => {
    const s = new Date(SHEET.start + 'T00:00:00'), e = new Date(SHEET.end + 'T00:00:00');
    e.setDate(e.getDate() + 1);
    return Math.min(1, Math.max(0, (Date.now() - s) / (e - s)));
};
// g = same shape as trackGeom (frac > 0 only where the row has a target).
// Hidden when the segment is zoomed out of view.
const todayLine = g => {
    const outer = y(g.y1);
    if (!SHEET || !SHEET.start || !SHEET.end) { return ''; }   // period without dates: no marker
    if (!(x(g.x1) - x(g.x0) > 0.004) || !(outer > 0) || !(g.frac > 0)) { return ''; }
    const a = x(g.x0 + (g.x1 - g.x0) * elapsed());
    const r1 = Math.max(0, outer - 1 - bandWidth(g)), r2 = Math.max(0, outer - 1);  // exactly the band, no overshoot
    return 'M' + (r1 * Math.sin(a)) + ',' + (-r1 * Math.cos(a))
         + 'L' + (r2 * Math.sin(a)) + ',' + (-r2 * Math.cos(a));
};
const todayLineOf = d => todayLine(trackGeom(d));

const middleArcLine = d => {
    const halfPi = Math.PI / 2;
    const angles = [x(d.x0) - halfPi, x(d.x1) - halfPi];
    const r = Math.max(0, (y(d.y0) + y(d.y1)) / 2);

    const middleAngle = (angles[1] + angles[0]) / 2;
    const invertDirection = middleAngle > 0 && middleAngle < Math.PI; // On lower quadrants write text ccw
    if (invertDirection) { angles.reverse(); }

    const path = d3.path();
    path.arc(0, 0, r, angles[0], angles[1], invertDirection);
    return path.toString();
};

const textFits = d => {
    const CHAR_SPACE = 6;

    const deltaAngle = x(d.x1) - x(d.x0);
    const r = Math.max(0, (y(d.y0) + y(d.y1)) / 2);
    const perimeter = r * deltaAngle;

    return d.data.name.length * CHAR_SPACE < perimeter;
};

const svg = d3.select('body').append('svg')
    .style('width', '100vw')
    .style('height', '100vh')
    .attr("id", "pie")
    .attr('viewBox', `${-width / 2} ${-height / 2} ${width} ${height}`)
    .on('click', function() {
        focusOn(); // Reset to top-level
        hideInfo();
        if (window.location.hash) {
            history.pushState("", document.title, window.location.pathname + window.location.search);
        }
        try {
            if (window.parent !== window && window.parent.location.hash) {
                window.parent.history.pushState(
                    "",
                    window.parent.document.title,
                    window.parent.location.pathname + window.parent.location.search
                );
            }
        } catch (e) { /* parent on another domain */ }
    });

// ---- Load and draw -------------------------------------------------------
// ---- Loading / error status ----------------------------------------------
const setStatus = (msg, isError) => {
    d3.select('#status')
        .classed('error', !!isError)
        .style('display', msg ? null : 'none')
        .text(msg || '');
};
const loadedAt = () => {
    const now = new Date();
    return d3.timeFormat('%-d %b %Y, %H:%M')(now);
};

// Load one period's tab and (re)draw the wheel. A later call wins over an earlier
// one still in flight, so switching periods quickly can't show the wrong data.
let loadToken = 0;
function loadPeriod(p) {
    const token = ++loadToken;
    SHEET = p;
    document.title = 'The EXP. Flywheel · ' + p.period;
    setStatus('Loading ' + p.period + '…', false);
    d3.csv(csvOf(p), function(error, data) {
        if (token !== loadToken) { return; }
        if (error || !data) {
            setStatus("Couldn't load " + p.period + ". Check its sheet tab is still published, then refresh.", true);
            return;
        }
        if (!data.length) {
            setStatus('The ' + p.period + ' sheet tab is empty.', true);
            return;
        }
        try {
            draw(data);
            setStatus('Data as of ' + loadedAt() + ' (Google may lag a few minutes)', false);
        } catch (e) {
            // e.g. a row whose parentId doesn't match any id
            setStatus("Couldn't build the chart: " + (e.message || e), true);
        }
    });
}

// ---- Period list, read from the sheet ----------------------------------------
const isFalse = v => /^(false|no|0)$/i.test(String(v == null ? '' : v).trim());
const isTrue = v => /^(true|yes|1)$/i.test(String(v == null ? '' : v).trim());
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

// From the Periods tab: [{ period, gid, start, end, isDefault }]
function periodsFromTab(rows) {
    return rows
        .map(r => ({
            period: (r.label || '').trim(),
            gid: (r.gid || '').trim(),
            start: isDate((r.start || '').trim()) ? r.start.trim() : null,
            end: isDate((r.end || '').trim()) ? r.end.trim() : null,
            isDefault: isTrue(r['default']),
            enabled: !isFalse(r.enabled)
        }))
        .filter(p => p.enabled && p.period && /^\d+$/.test(p.gid));
}

// Fallback when the Periods tab can't be read: every published tab except Periods,
// by name, from the sheet's "Publish to web" page. No dates, so no today marker.
function periodsFromPublishedTabs(html) {
    const found = [], re = /name: "([^"]+)", pageUrl: "[^"]*gid=(\d+)/g;
    let m;
    while ((m = re.exec(html))) {
        if (m[2] !== PERIODS_GID) {
            found.push({ period: m[1].replace(/\\u0026/g, '&'), gid: m[2], start: null, end: null });
        }
    }
    return found;
}

function loadPeriodList(done) {
    d3.csv(csvOfGid(PERIODS_GID), function(error, rows) {
        const list = (!error && rows) ? periodsFromTab(rows) : [];
        if (list.length) { return done(list); }
        d3.text(SHEET_PUB + '/pubhtml', function(err2, html) {
            done(!err2 && html ? periodsFromPublishedTabs(html) : []);
        });
    });
}

// Which period to open on: ?period= in the address, else the sheet's default,
// else the one containing today, else the first.
function initialPeriod() {
    const wanted = new URLSearchParams(window.location.search).get('period');
    const today = new Date().toISOString().slice(0, 10);
    return PERIODS.find(p => p.period === wanted)
        || PERIODS.find(p => p.isDefault)
        || PERIODS.find(p => p.start && p.end && p.start <= today && today <= p.end)
        || PERIODS[0];
}

// ---- Period dropdown -------------------------------------------------------
// This script runs before the page's controls exist, so wait for them.
document.addEventListener('DOMContentLoaded', function() {
    setStatus('Loading…', false);
    loadPeriodList(function(list) {
        PERIODS = list;
        if (!PERIODS.length) {
            setStatus("Couldn't find any periods. Check the Periods tab is published and lists at least one tab, then refresh.", true);
            return;
        }
        const periodSelect = d3.select('#period');
        periodSelect.selectAll('option')
            .data(PERIODS)
            .enter().append('option')
            .attr('value', p => p.period)
            .text(p => p.period);
        periodSelect
            .property('value', initialPeriod().period)
            .property('disabled', PERIODS.length < 2)
            .on('change', function() {
                const p = PERIODS.find(q => q.period === this.value);
                if (!p || p === SHEET) { return; }
                // Keep the choice in the address bar (?period=…), with the mode and #focus.
                const params = new URLSearchParams(window.location.search);
                params.set('period', p.period);
                history.replaceState(history.state, '', window.location.pathname + '?' + params.toString() + window.location.hash);
                loadPeriod(p);
            });
        loadPeriod(initialPeriod());
    });
});

function draw(data) {
    // Start from a clean, zoomed-out wheel (matters when switching periods).
    svg.interrupt('zoom');
    svg.selectAll('g.slice').remove();
    x.domain([0, 1]);
    y.domain([0, 1]);
    hideInfo();

    const tree = DataStructures.Tree.createFromFlatTable(data),
    simple = tree.toSimpleObject(function(objectToDecorate, originalNode) {
        objectToDecorate.dri = (originalNode.DRI || '').trim();
        objectToDecorate.type = (originalNode.type || '').trim();
        Object.keys(MODES).forEach(m => {
            const c = MODES[m];
            objectToDecorate[m] = {
                size: Math.max(0, toNumber(originalNode[c.target]) || 0),
                pct: originalNode[c.pct],
                target: toNumber(originalNode[c.target]),
                actual: toNumber(originalNode[c.actual])
            };
        });
        if (objectToDecorate.children && objectToDecorate.children.length == 0) {
            delete objectToDecorate.children;
        }
        return objectToDecorate;
    });

    root = d3.hierarchy(simple);

    // Actuals: use the row's own figure if filled, otherwise the sum of its children's.
    root.eachAfter(d => {
        d.agg = {};
        Object.keys(MODES).forEach(m => {
            const own = d.data[m].actual;
            if (own != null) { d.agg[m] = own; return; }
            const kids = (d.children || []).map(c => c.agg[m]).filter(v => v != null);
            d.agg[m] = kids.length ? kids.reduce((a, b) => a + b, 0) : null;
        });
    });
    // root.eachAfter(d => {
    // d.agg = {};
    // Object.keys(MODES).forEach(m => {
    //     const own = d.data[m].actual;
    //     const kids = (d.children || [])
    //         .map(c => c.agg[m])
    //         .filter(v => v != null);

    //     d.agg[m] = (own != null || kids.length)
    //         ? (own ?? 0) + kids.reduce((a, b) => a + b, 0)
    //         : null;
    //     });
    // });

    sizeMemo = new Map();
    root.sum(sizeOf);
    currentFocus = root;

    const slice = svg.selectAll('g.slice')
        .data(partition(root).descendants());

    slice.exit().remove();

    const newSlice = slice.enter()
        .append('g').attr('class', 'slice')
        .on('click', function(d) {
            d3.event.stopPropagation();
            const id = d.data.workcode;
            history.pushState({ id: id }, "", "#" + id);
            focusOn(d);
            showInfo(d, this);  // so taps on phones show the panel too
        });

    newSlice.append('title')
        .text(titleText);

    newSlice.append('path')
        .attr('class', 'main-arc')
        .style('fill', colorOf)
        .style('opacity', depthOpacity)
        .attr('d', arc)
        .on('mouseover', function(d) { showInfo(d, this.parentNode); });

    newSlice.append('path')
        .attr('class', 'track-arc')
        .attr('d', d => bandArc(trackGeom(d)));

    newSlice.append('path')
        .attr('class', 'progress-arc')
        .style('fill', progressColor)
        .attr('d', d => bandArc(progressGeom(d)));

    // Black "today" tick across the band, on top of the progress fill.
    newSlice.append('path')
        .attr('class', 'today-line')
        .style('stroke', '#333')
        .style('stroke-width', '1px')
        .style('fill', 'none')
        .style('pointer-events', 'none')
        .attr('d', todayLineOf);

    newSlice.append('path')
        .attr('class', 'hidden-arc')
        .attr('id', (_, i) => `hiddenArc${i}`)
        .attr('d', middleArcLine);

    const text = newSlice.append('text')
        .attr('display', d => textFits(d) ? null : 'none')
        .style('fill', '#fff');

    // White contour
    text.append('textPath')
        .attr('startOffset', '50%')
        .attr('xlink:href', (_, i) => `#hiddenArc${i}`)
        .text(d => d.data.name)
        .style('fill', 'none')
        .style('stroke', '#666')
        .style('stroke-width', 2)
        .style('stroke-linejoin', 'round');

    text.append('textPath')
        .attr('startOffset', '50%')
        .attr('xlink:href', (_, i) => `#hiddenArc${i}`)
        .text(d => d.data.name);

    d3.select('#pie').on('mouseleave', hideInfo);
    updateModeButtons();

    const id = window.location.hash.substring(1);
    if (id) {
        const d = findDataById(id);
        if (d) { focusOn(d); }
    }
}

// ---- Zoom ----------------------------------------------------------------
function focusOn(d = { x0: 0, x1: 1, y0: 0, y1: 1 }) {
    currentFocus = d.data ? d : root;

    const transition = svg.transition('zoom')
        .duration(750)
        .tween('scale', () => {
            const xd = d3.interpolate(x.domain(), [d.x0, d.x1]),
                yd = d3.interpolate(y.domain(), [d.y0, 1]);
            return t => { x.domain(xd(t)); y.domain(yd(t)); };
        });

    transition.selectAll('path.main-arc')
        .attrTween('d', d => () => arc(d));

    transition.selectAll('path.track-arc')
        .attrTween('d', d => () => bandArc(trackGeom(d)));

    transition.selectAll('path.progress-arc')
        .attrTween('d', d => () => bandArc(progressGeom(d)));

    transition.selectAll('path.today-line')
        .attrTween('d', d => () => todayLineOf(d));

    transition.selectAll('path.hidden-arc')
        .attrTween('d', d => () => middleArcLine(d));

    transition.selectAll('text')
        .attrTween('display', d => () => textFits(d) ? null : 'none');

    moveStackToFront(d);

    function moveStackToFront(elD) {
        svg.selectAll('.slice').filter(d => d === elD)
            .each(function(d) {
                this.parentNode.appendChild(this);
                if (d.parent) { moveStackToFront(d.parent); }
            });
    }
}

// ---- Info panel and hover --------------------------------------------------
function showInfo(d, sliceEl) {
    const esc = v => String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const m = MODES[mode];
    const r = ratioOf(d);
    const row = (label, value, cls) =>
        '<dt>' + label + '</dt><dd' + (cls ? ' class="' + cls + '"' : '') + '>' + value + '</dd>';

    const actualText = fmt(actualOf(d))
        + (actualOf(d) == null ? '' : ' K HKD')
        + (r == null ? '' : ' <span class="pct">(' + Math.round(r * 100) + '%)</span>');
    const actualClass = r == null ? '' : (r > 1 ? (mode === 'cost' ? 'over' : 'ahead') : '');

    let rows = row('DRI', esc(d.data.dri) || '—', d.data.dri ? 'dri' : 'muted');
    if (d.parent) {
        rows += row(m.label + ' share', esc(pctOf(d) || '-') + '% of ' + esc(d.data.parentcode));
    }
    rows += row(m.targetLabel.charAt(0).toUpperCase() + m.targetLabel.slice(1), fmt(targetOf(d)) + ' K HKD')
          + row('Actual', actualText, actualClass);
    // Profitability: operating margin on actuals only, with revenue-to-cost cover in brackets.
    if (hasActualMargin(d)) {
        const f = finOf(d), mg = marginOf(f), cv = coverOf(f);
        let marginText, marginClass = '';
        if (f.rev <= 0) {
            marginText = 'no revenue';
            marginClass = 'over';
        } else {
            marginText = (mg >= 0 ? '+' : '') + Math.round(mg * 100) + '%'
                + (cv == null ? '' : ' <span class="pct">(' + cv.toFixed(2) + '× cost)</span>');
            marginClass = mg > 0 ? 'profit' : 'over';
        }
        rows += row('Margin', marginText, marginClass);
    }
    if (d.parent) {
        rows += row('Status', '<span class="dot" style="background:' + colorOf(d) + '"></span>'
            + esc(statusOf(d)));
    }

    const html =
          (d.parent ? '<div class="id">' + esc(d.data.workcode) + '</div>' : '')
        + '<dl class="facts">' + rows + '</dl>'
        + (onelinerOf(d) ? '<p class="oneliner">' + esc(onelinerOf(d)) + '</p>' : '');

    d3.select('#title').text(d.data.name);
    d3.select('#detail').html(html);
    d3.select('#info').style('visibility', '');

    // Fade everything, then light up the hovered segment.
    svg.selectAll('path.main-arc, path.track-arc, path.progress-arc, path.today-line')
        .interrupt('fade')
        .style('opacity', 0.3);
    if (sliceEl) {
        d3.select(sliceEl).selectAll('path.main-arc, path.track-arc, path.progress-arc, path.today-line')
            .style('opacity', 1);
    }
}

function hideInfo() {
    d3.select('#info').style('visibility', 'hidden');

    // A named transition, so zoom and mode changes can't cancel it.
    svg.selectAll('path.main-arc')
        .transition('fade').duration(1000)
        .style('opacity', depthOpacity);
    svg.selectAll('path.track-arc, path.progress-arc, path.today-line')
        .transition('fade').duration(1000)
        .style('opacity', 1);
}

function findDataById(id) {
    const nodes = svg.selectAll('g.slice').data();
    return nodes.find(d => d.data.workcode === id);
}

window.addEventListener('popstate', function(event) {
    if (event.state && event.state.id) {
        const d = findDataById(event.state.id);
        if (d) { focusOn(d); }
    } else {
        focusOn();
    }
});

// ---- Mode switching --------------------------------------------------------
function setMode(newMode) {
    if (!MODES[newMode] || newMode === mode || !root) { return; }

    // Where every segment and band is now…
    const before = new Map();
    root.each(d => before.set(d, { x0: d.x0, x1: d.x1, p: progressGeom(d).frac, t: trackGeom(d).frac }));

    // …then re-size the tree for the new mode.
    mode = newMode;
    sizeMemo = new Map();
    root.sum(sizeOf);
    partition(root);

    const f = currentFocus || root;
    const xd = d3.interpolate(x.domain(), [f.x0, f.x1]);
    const between = d => {
        const b = before.get(d);
        const i = d3.interpolate(
            { x0: b.x0, x1: b.x1, p: b.p, t: b.t },
            { x0: d.x0, x1: d.x1, p: progressGeom(d).frac, t: trackGeom(d).frac });
        return t => {
            const v = i(t);
            return { x0: v.x0, x1: v.x1, y0: d.y0, y1: d.y1, p: v.p, t: v.t, data: d.data };
        };
    };

    const tr = svg.transition('zoom')
        .duration(750)
        .tween('scale', () => t => { x.domain(xd(t)); });

    tr.selectAll('path.main-arc')
        .attrTween('d', d => { const g = between(d); return t => arc(g(t)); });
    tr.selectAll('path.track-arc')
        .attrTween('d', d => { const g = between(d); return t => { const v = g(t); v.frac = v.t; return bandArc(v); }; });
    tr.selectAll('path.progress-arc')
        .attrTween('d', d => { const g = between(d); return t => { const v = g(t); v.frac = v.p; return bandArc(v); }; });
    tr.selectAll('path.today-line')
        .attrTween('d', d => { const g = between(d); return t => { const v = g(t); v.frac = v.t; return todayLine(v); }; });
    tr.selectAll('path.hidden-arc')
        .attrTween('d', d => { const g = between(d); return t => middleArcLine(g(t)); });
    tr.selectAll('text')
        .attrTween('display', d => { const g = between(d); return t => textFits(g(t)) ? null : 'none'; });

    svg.selectAll('path.progress-arc').style('fill', progressColor);
    svg.selectAll('g.slice title').text(titleText);
    updateModeButtons();

    // Keep the mode in the address bar (?mode=revenue) without losing the #focus.
    const params = new URLSearchParams(window.location.search);
    params.set('mode', mode);
    history.replaceState(history.state, '', window.location.pathname + '?' + params.toString() + window.location.hash);
}

function updateModeButtons() {
    d3.selectAll('#modes button')
        .classed('active', function() { return this.getAttribute('data-mode') === mode; });
}

document.addEventListener('click', function(e) {
    const btn = e.target.closest && e.target.closest('#modes button');
    if (btn) { setMode(btn.getAttribute('data-mode')); }
});

// ---- Resize / rotate --------------------------------------------------------
let resizeTimer = null;
window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
        measure();
        y.range([maxRadius * .1, maxRadius]);
        svg.attr('viewBox', `${-width / 2} ${-height / 2} ${width} ${height}`);
        svg.selectAll('path.main-arc').attr('d', arc);
        svg.selectAll('path.track-arc').attr('d', d => bandArc(trackGeom(d)));
        svg.selectAll('path.progress-arc').attr('d', d => bandArc(progressGeom(d)));
        svg.selectAll('path.today-line').attr('d', todayLineOf);
        svg.selectAll('path.hidden-arc').attr('d', middleArcLine);
        svg.selectAll('g.slice text').attr('display', d => textFits(d) ? null : 'none');
    }, 150);
});