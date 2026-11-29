/**
 * Extension page `ui/popup.html`. Reads
 * only the persisted TabStateRecord of the active tab through UI_GET_STATE
 * (R10) and re-renders on STATE_UPDATED. All text via textContent from the i18n
 * catalogue (view model: ./model.ts).
 *
 * Three views: the summary (the state's shield, title and sentence, the site, what to do), the
 * details (where the code comes from, what was checked, what is not) and the consent text of a
 * payment script. The view stays put across state updates while it still applies.
 */

import {PAGES, type TabStateRecord} from '../../contracts.ts';
import {t} from '../../i18n/t.ts';
import type {PageBridge} from '../shared/bridge.ts';
import type {ActionIcon} from '../../platform/iconPaths.ts';
import {button, el, link, mount} from '../shared/dom.ts';
import {uiWarn} from '../shared/log.ts';
import {renderPageError, startPage, type PageContext} from '../shared/page.ts';
import {missingPatterns} from '../onboarding/model.ts';
import {blockedTabView, popupView, type LinkView, type PopupView} from './model.ts';

async function activeTab(bridge: PageBridge): Promise<number | null> {
  const tabs = await bridge.ext.tabs.query({active: true, currentWindow: true});
  const id = tabs[0]?.id;
  return typeof id === 'number' ? id : null;
}

async function openPage(bridge: PageBridge, page: string, fragment = ''): Promise<void> {
  await bridge.ext.tabs.create({
    url: bridge.ext.runtime.getURL(`${page}${fragment}`),
    active: true,
  });
  window.close();
}

function linkOf(v: LinkView | null): HTMLElement | null {
  return v ? link(v.href, v.text, v.title) : null;
}

/** Which view the popup shows; it survives re-renders (state updates) while it still applies. */
type Screen =
  {readonly k: 'summary'} | {readonly k: 'details'} | {readonly k: 'consent'; readonly id: string};

/** The control a newly shown view puts the keyboard focus on. */
interface Focus {
  target: HTMLElement | null;
}

/** A state shield: one of the toolbar's SVG icons, drawn by popup.css. */
function shield(icon: ActionIcon, size: 'lg' | 'sm'): HTMLElement {
  return el('span', {
    class: `shield shield-${size} shield-${icon}`,
    attrs: {'aria-hidden': 'true'},
  });
}

function iconButton(kind: string, label: string, onClick: () => void): HTMLElement {
  return el('button', {
    class: `icon-btn icon-${kind}`,
    attrs: {type: 'button', 'aria-label': label, title: label},
    on: {click: onClick},
  });
}

/** The bar on top of the details and consent views: back to the summary, and a heading. */
function subBar(
  heading: string,
  back: () => void,
  view: PopupView | null,
  focus: Focus,
): HTMLElement {
  const backButton = el('button', {
    class: 'icon-btn icon-back',
    attrs: {type: 'button', 'aria-label': t('popup_btn_back'), title: t('popup_btn_back')},
    on: {click: back},
  });
  focus.target = backButton;
  return el(
    'div',
    {class: 'sub-bar'},
    backButton,
    el('h1', null, heading),
    view
      ? el(
          'span',
          {class: `state-chip state-chip-${view.colour}`},
          shield(view.icon, 'sm'),
          view.title,
        )
      : null,
  );
}

function summary(
  ctx: PageContext,
  tab: number,
  view: PopupView,
  rerender: () => void,
  missingAccess: boolean,
  go: (screen: Screen) => void,
  focus: Focus,
): HTMLElement[] {
  const {bridge} = ctx;
  const b = view.buttons;
  const next = view.protected
    ? el(
        'button',
        {
          class: 'btn btn-outline btn-next',
          attrs: {type: 'button'},
          on: {click: () => go({k: 'details'})},
        },
        t('popup_btn_details'),
      )
    : null;
  focus.target = next;
  const status = el(
    'section',
    {class: `status status-${view.colour}`, attrs: {'aria-live': 'polite', role: 'status'}},
    shield(view.icon, 'lg'),
    el('h1', {class: 'state-title'}, view.title),
    view.lead ? el('p', {class: 'lead'}, view.lead) : null,
    el('p', {class: 'sentence'}, view.sentence),
    view.site ? el('p', {class: 'site mono'}, view.site) : null,
    view.context
      ? el(
          'p',
          {class: 'context'},
          view.context.text,
          view.context.release
            ? [view.context.text === '' ? '' : ' · ', linkOf(view.context.release)]
            : null,
        )
      : null,
  );

  // What the engine saw, in the state's colour: the open alert, the reasons, the flags.
  const lines = [
    ...(view.alert ? [el('p', {class: 'strong'}, view.alert)] : []),
    ...view.reasons.map(r => el('p', null, r)),
    ...view.flags.map(f => el('p', null, f)),
    ...(view.coResident ? [el('p', null, view.coResident)] : []),
  ];
  const tone = view.colour === 'red' ? 'red' : view.colour === 'amber' ? 'amber' : 'plain';
  const notice = lines.length > 0 ? el('div', {class: `notice notice-${tone}`}, lines) : null;

  const progress = view.unknownBuild
    ? el(
        'div',
        {class: 'progress-line'},
        view.unknownBuild.running
          ? el('div', {class: 'indeterminate', attrs: {'aria-hidden': 'true'}})
          : null,
        el('p', null, view.unknownBuild.text),
      )
    : null;

  // Required access is missing (the "!" on the icon); the grant button below already covers this
  // tab's own origin, so the setup checklist is offered only without it.
  const accessMissing = missingAccess && b.grant === null;
  const accessNotice = accessMissing
    ? el('p', {class: 'notice notice-red'}, t('onboarding_permissions_missing'))
    : null;

  const actions = el(
    'div',
    {class: 'actions'},
    accessMissing
      ? button(t('options_link_onboarding'), () => void openPage(bridge, PAGES.onboarding), {
          kind: 'primary',
        })
      : null,
    b.checklist
      ? button(
          t('popup_btn_checklist'),
          () => void openPage(bridge, PAGES.incidents, `#${b.checklist!.incidentId}`),
          {kind: view.colour === 'red' ? 'danger' : 'primary'},
        )
      : null,
    b.grant
      ? button(
          t('popup_btn_grant'),
          () => {
            // permissions.request must be the first await of the click handler.
            void bridge.ext.permissions
              .request({origins: [b.grant!.pattern]})
              .then(() => rerender())
              .catch(error => uiWarn('grant-failed', error));
          },
          {kind: 'primary'},
        )
      : null,
    b.allowStyle
      ? button(t('popup_btn_allow_style'), () => {
          // The allowance is read when the stylesheet loads, so the tab loads again; the cache is
          // bypassed so that Firefox fetches the stylesheet instead of reusing a copy it holds.
          void bridge
            .call('UI_ALLOW_FOR_TAB', {
              tab,
              allowance: {k: 'server-style', path: b.allowStyle!.path},
            })
            .then(() => bridge.ext.tabs.reload(tab, {bypassCache: true}))
            .then(() => window.close())
            .catch(error => uiWarn('allow-style-failed', error));
        })
      : null,
    // The consent text first (its own view); agreeing reloads the tab with the vendor allowed for
    // that one page load.
    b.allowThirdParty.map(tp =>
      button(t('popup_btn_allow_third_party', [tp.label]), () => go({k: 'consent', id: tp.id})),
    ),
    next,
  );

  return [status, notice, accessNotice, progress, actions].filter(
    (x): x is HTMLElement => x !== null,
  );
}

function details(
  ctx: PageContext,
  tab: number,
  view: PopupView,
  go: (s: Screen) => void,
  focus: Focus,
): HTMLElement[] {
  const {bridge} = ctx;
  const p = view.provenance;
  const provenance = p
    ? el(
        'section',
        {class: 'sec'},
        el('h2', null, t('popup_provenance_heading')),
        el(
          'dl',
          {class: 'kv'},
          el('dt', null, t('popup_label_app')),
          el('dd', null, p.app),
          p.deployment
            ? [el('dt', null, t('popup_label_deployment')), el('dd', null, p.deployment)]
            : null,
          p.version ? [el('dt', null, t('popup_label_version')), el('dd', null, p.version)] : null,
          p.release
            ? [el('dt', null, t('popup_label_release')), el('dd', null, linkOf(p.release))]
            : null,
          p.commit
            ? [el('dt', null, t('popup_label_commit')), el('dd', {class: 'mono'}, linkOf(p.commit))]
            : null,
          p.assurance
            ? [el('dt', null, t('popup_label_assurance')), el('dd', null, p.assurance)]
            : null,
        ),
        p.source ? el('p', {class: 'muted small'}, p.source) : null,
        p.artifact ? el('p', {class: 'muted small mono'}, p.artifact) : null,
      )
    : null;

  const coverage =
    view.coverage || view.serverStyle || view.serverStyleNote
      ? el(
          'section',
          {class: 'sec'},
          el('h2', null, t('popup_coverage_heading')),
          view.coverage
            ? [
                el(
                  'ul',
                  {class: 'cells'},
                  view.coverage.cells.map(c =>
                    el(
                      'li',
                      {class: 'cell'},
                      el('strong', null, c.value),
                      el('span', null, c.label),
                    ),
                  ),
                ),
                el('p', {class: 'muted small'}, view.coverage.others),
              ]
            : null,
          view.serverStyle ? el('p', null, view.serverStyle) : null,
          view.serverStyleNote ? el('p', {class: 'muted small'}, view.serverStyleNote) : null,
        )
      : null;

  const limits =
    view.limits.length > 0
      ? el(
          'section',
          {class: 'sec'},
          el('h2', null, t('popup_limits_heading')),
          el(
            'ul',
            {class: 'plain'},
            view.limits.map(l => el('li', null, l)),
          ),
        )
      : null;

  const files = view.buttons.details
    ? el(
        'button',
        {
          class: 'linklike strong',
          attrs: {type: 'button'},
          on: {click: () => void openPage(bridge, PAGES.details, `#${tab}`)},
        },
        t('popup_btn_all_files'),
      )
    : null;

  return [
    subBar(t('popup_btn_details'), () => go({k: 'summary'}), view, focus),
    el(
      'div',
      {class: 'sub-body'},
      provenance,
      coverage,
      limits,
      files,
      el('p', {class: 'muted small'}, t('popup_in_page_note')),
    ),
  ];
}

function consent(
  ctx: PageContext,
  tab: number,
  view: PopupView,
  tp: PopupView['buttons']['allowThirdParty'][number],
  go: (s: Screen) => void,
  focus: Focus,
): HTMLElement[] {
  return [
    subBar(t('consent_third_party_heading', [tp.label]), () => go({k: 'summary'}), view, focus),
    el(
      'div',
      {class: 'sub-body'},
      el(
        'div',
        {class: 'notice notice-amber'},
        tp.consent.map(line => el('p', null, line)),
      ),
      el(
        'div',
        {class: 'actions'},
        button(
          t('consent_third_party_confirm', [tp.label]),
          () => {
            void ctx.bridge
              .call('UI_ALLOW_FOR_TAB', {tab, allowance: {k: 'third-party', id: tp.id}})
              .then(() => window.close())
              .catch(error => uiWarn('allow-third-party-failed', error));
          },
          {kind: 'danger'},
        ),
        button(t('consent_third_party_cancel'), () => go({k: 'summary'})),
      ),
    ),
  ];
}

/** The screen to show for `view`: a details or consent view falls back to the summary once it no longer applies. */
function screenFor(want: Screen, view: PopupView): Screen {
  if (want.k === 'details' && !view.protected) return {k: 'summary'};
  if (want.k === 'consent' && !view.buttons.allowThirdParty.some(tp => tp.id === want.id))
    return {k: 'summary'};
  return want;
}

/** Renders the current screen; returns the control a newly shown view should focus. */
function render(
  ctx: PageContext,
  tab: number,
  view: PopupView,
  rerender: () => void,
  missingAccess: boolean,
  nav: {screen: Screen},
): HTMLElement | null {
  const {bridge} = ctx;
  nav.screen = screenFor(nav.screen, view);
  const go = (screen: Screen): void => {
    nav.screen = screen;
    // Keyboard and screen-reader users land on the new view's first control.
    render(ctx, tab, view, rerender, missingAccess, nav)?.focus();
  };
  const focus: Focus = {target: null};
  const s = nav.screen;
  if (s.k === 'details') {
    mount(ctx.root, details(ctx, tab, view, go, focus));
    return focus.target;
  }
  if (s.k === 'consent') {
    const tp = view.buttons.allowThirdParty.find(x => x.id === s.id)!;
    mount(ctx.root, consent(ctx, tab, view, tp, go, focus));
    return focus.target;
  }
  const header = el(
    'header',
    {class: 'popup-header'},
    el('span', {class: 'brand'}, shield('default', 'sm'), t('extName')),
    el(
      'span',
      {class: 'header-actions'},
      iconButton('bell', t('popup_link_incidents'), () => void openPage(bridge, PAGES.incidents)),
      iconButton('gear', t('popup_link_options'), () => {
        void bridge.ext.runtime.openOptionsPage().then(() => window.close());
      }),
    ),
  );
  mount(ctx.root, header, summary(ctx, tab, view, rerender, missingAccess, go, focus));
  return focus.target;
}

void startPage('popup_page_title', async ctx => {
  const tab = await activeTab(ctx.bridge);
  const version = ctx.bridge.ext.runtime.getManifest().version;
  // A denied top-level document is replaced by the blocked page and its session ends, so the tab
  // has no record. The tab's URL needs host permission; its frame's URL needs only webNavigation.
  const blockedUrl = ctx.bridge.ext.runtime.getURL(PAGES.blocked);
  const onBlockedPage = async (): Promise<boolean> => {
    if (tab === null) return false;
    const f = await ctx.bridge.ext.webNavigation
      ?.getFrame?.({tabId: tab, frameId: 0})
      .catch(() => null);
    return typeof f?.url === 'string' && f.url.startsWith(blockedUrl);
  };
  const nav: {screen: Screen} = {screen: {k: 'summary'}};
  // Most state updates change nothing the popup shows; rendering them anyway would take the
  // keyboard focus away and make screen readers announce the state again.
  let shown: string | null = null;
  const show = (tabId: number, view: PopupView, rerender: () => void, missingAccess: boolean) => {
    const key = JSON.stringify([view, missingAccess]);
    if (key === shown) return;
    shown = key;
    render(ctx, tabId, view, rerender, missingAccess, nav);
  };
  const refresh = async (): Promise<void> => {
    const onboarding = await ctx.bridge.call('UI_GET_ONBOARDING', {}).catch(() => null);
    const missingAccess = onboarding ? missingPatterns(onboarding).length > 0 : false;
    if (tab === null) {
      show(-1, popupView(null, version), () => undefined, missingAccess);
      return;
    }
    let record: TabStateRecord | null;
    try {
      record = await ctx.bridge.call('UI_GET_STATE', {tab});
    } catch (error) {
      uiWarn('state-unavailable', error);
      shown = null;
      renderPageError(ctx.root, 'popup_error');
      return;
    }
    const view =
      record === null && (await onBlockedPage())
        ? blockedTabView(version)
        : popupView(record, version);
    show(tab, view, () => void refresh(), missingAccess);
  };
  await refresh();
  ctx.bridge.onBroadcast((type, payload) => {
    if (type === 'STATE_UPDATED' && (payload as {tab: number}).tab === tab) void refresh();
  });
});
