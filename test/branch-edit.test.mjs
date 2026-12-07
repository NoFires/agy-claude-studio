import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import forkCore from '../src/fork-core.js';
import mount from '../src/ui-runtime.js';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const source = readFileSync(new URL('../src/runtime/chat-actions.js', import.meta.url), 'utf8');
const cid = 'test-conversation-42';
const text = '  line one\nline two <b>&  ';
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(t) {
  const { sandbox, body, card, cleanup } = createPassiveQuotaSandbox({ cascadeId: cid });
  t.after(cleanup);
  const doc = sandbox.document;
  const view = card.closest('[data-testid="conversation-view"]');
  const ed = card.querySelector('[contenteditable="true"]');
  const make = (tag, testId, parent) => {
    const el = doc.createElement(tag);
    if (testId) el.setAttribute('data-testid', testId);
    parent?.appendChild(el);
    return el;
  };
  const row = make('div', 'user-input-step', view);
  const content = make('div', 'user-message-content', row);
  content.textContent = text;
  const calls = [], events = [], confirmations = [];
  const root = { tag: 3, stateNode: {} };
  root.stateNode.current = root;
  const viewFiber = { stateNode: view, return: root };
  const owner = { cascadeId: cid, revertToIndex(index) { calls.push(index); } };
  const ownerFiber = { memoizedProps: owner, return: viewFiber };
  const props = {
    step: { metadata: { sourceTrajectoryStepInfo: { stepIndex: 0 } }, step: { case: 'userInput', value: { query: text } } },
  };
  row.__reactFiber$test = { stateNode: row, memoizedProps: props, return: ownerFiber };
  const summary = { status: 1 };
  const state = { trajectorySummaries: { summaries: { [cid]: summary } } };
  const runtime = {
    cfg: { branchEditResend: true, conversationFork: false }, forkCore,
    setTimeout: sandbox.setTimeout, clearTimeout: sandbox.clearTimeout,
    getLang: () => 'en', uiText: () => ({
      branchEditLabel: 'Edit from here', branchEditConfirm: 'Remove this message and later replies?',
      branchEditUnavailable: 'Check the conversation and your draft.',
      branchEditSaveOriginal: 'Save original message (.txt)', branchEditDiscard: 'Discard backup',
    }),
    findHostReduxStore: () => ({ getState: () => state }),
  };
  class DataTransfer { setData(k, v) { assert.equal(k, 'text/plain'); this.text = v; } }
  class ClipboardEvent { constructor(type, init) { Object.assign(this, init, { type }); } }
  Object.assign(sandbox, { DataTransfer, ClipboardEvent, confirm: msg => { confirmations.push(msg); return true; } });
  doc.documentElement.setAttribute('data-ag-cs-style', '1');
  const children = [{ type: 'paragraph', children: [] }];
  ed.__lexicalEditor = { getEditorState: () => ({ toJSON: () => ({ root: { children } }) }) };
  ed.focus = () => { doc.activeElement = ed; };
  ed.dispatchEvent = e => { events.push(e.type); ed.textContent = e.clipboardData.text;
    children[0].children = [{ type: 'text', text: ed.textContent }]; e.defaultPrevented = true; };
  vm.runInNewContext(source, sandbox);
  const api = sandbox.__agCsRuntimeParts[0](runtime);
  const sync = () => { api.syncBranchEditButtons(); return row.querySelector('.ag-cs-branch-edit'); };
  const click = (btn = sync()) => { assert.ok(btn, 'available edit action'); btn.dispatch('click', { isTrusted: true }); };
  return { api, sync, click, owner, ownerFiber, props, root, viewFiber, row, view, ed, text, cid, doc, body, card,
    content, calls, events, make, summary, state, confirmations, runtime, sandbox, children };
}

test('committed row callback alone receives the exact source index; only the confirmed draft is filled', async t => {
  const f = fixture(t);
  const btn = f.sync();
  assert.equal(btn.getAttribute('aria-label'), 'Edit from here');
  assert.equal(f.sync(), btn);
  btn.dispatch('click', { isTrusted: false });
  assert.equal(f.confirmations.length, 0);
  f.sandbox.confirm = () => false;
  f.click(btn);
  assert.deepEqual(f.calls, []);
  const messages = [];
  f.sandbox.confirm = msg => { messages.push(msg); return true; };
  f.click(btn);
  await tick();
  assert.deepEqual(f.calls, [0]);
  assert.deepEqual(messages, ['Remove this message and later replies?']);
  assert.deepEqual(f.events, ['paste']); // No Enter, submit event, or send-button click.
  assert.equal(f.ed.textContent, text);
  assert.equal(f.sync(), null);
});

test('no broad or stale callback, malformed index, foreign step or lossy message fallback', t => {
  for (const change of [
    f => { f.ownerFiber.child = { memoizedProps: { revertToIndex: f.owner.revertToIndex } }; delete f.owner.revertToIndex; },
    f => { f.viewFiber.return.memoizedProps = f.owner; f.ownerFiber.memoizedProps = {}; },
    f => { f.owner.revertToIndex = f.owner.revertToIndex.bind(null, 7); },
    f => { f.owner.cascadeId = 'other'; },
    f => { delete f.owner.cascadeId; },
    f => { f.props.step.step.case = 'plannerResponse'; },
    f => { f.owner.stepIndex = 100; delete f.props.step.metadata; },
    f => { f.props.stepIndex = 4; },
    f => { f.props.stepIndex = -1; },
    f => { f.row.setAttribute('data-step-index', '9'); },
    f => { f.props.step.step.value.attachments = [{}]; },
    f => { f.props.step.step.value.query = '<SYSTEM_MESSAGE>hidden</SYSTEM_MESSAGE>' + text; },
    f => { f.root.stateNode.current = {}; },
    f => { f.row.setAttribute('data-testid', 'agent-response'); },
    f => { f.view.setAttribute('data-cascade-id', 'other'); },
    f => { f.view.removeAttribute('data-cascade-id'); },
  ]) {
    const f = fixture(t);
    change(f);
    assert.equal(f.sync(), null, change.toString());
    assert.deepEqual(f.calls, []);
  }
});

test('committed alternate wins over stale initial Fiber', t => {
  const f = fixture(t);
  const current = f.row.__reactFiber$test;
  f.row.__reactFiber$test = {
    stateNode: f.row, memoizedProps: { ...f.props, stepIndex: 222 },
    return: { stateNode: f.view, return: { tag: 3, stateNode: f.root.stateNode } },
    alternate: current,
  };
  assert.equal(forkCore.inspectBranchEditTarget(f.row, f.view, cid)?.handler, f.owner.revertToIndex);
});

test('missing or ambiguous composer, active generation, pending input and rich/text drafts block edits', t => {
  for (const change of [
    f => { f.ed.remove(); f.make('textarea', null, f.body); },
    f => { f.make('div', 'agent-input-box', f.view); },
    f => { f.ed.closest('[data-testid="agent-input-box"]').setAttribute('data-cascade-id', 'other'); },
    f => { f.view.setAttribute('data-visible', 'false'); },
    f => { const sub = f.make('div', 'subagent-tab-conversation', f.view); sub.appendChild(f.row); },
    f => { f.owner.isRunning = true; },
    f => { f.summary.status = 2; },
    f => { f.summary.status = 'unknown'; },
    f => { f.summary.notFullyIdle = true; },
    f => { f.summary.fullyIdle = false; },
    f => { f.summary.hasRunningSubagents = true; },
    f => { f.make('button', 'input-cancel-button', f.card); },
    f => { f.make('div', 'running-items-panel', f.view).classList.add('grid-rows-[1fr]'); },
    f => { const fs = f.make('fieldset', null, f.view); fs.setAttribute('disabled', ''); fs.appendChild(f.row); },
    f => { f.ed.textContent = ' '; },
    f => { f.children[0].children.push({ type: 'mention', text: '' }); },
    f => { f.ed._agCsComposing = true; },
    f => { f.make('span', 'attachment-preview', f.card); },
    f => { f.ed.__lexicalEditor = null; },
    f => { f.ed.__lexicalEditor.isEditable = () => false; },
  ]) {
    const f = fixture(t);
    const staleBtn = f.sync();
    change(f);
    f.click(staleBtn);
    assert.equal(f.sync(), null, change.toString());
    assert.deepEqual(f.calls, []);
  }
});

test('revalidate after confirmation, without chasing a replacement handler or view', async t => {
  for (const change of [
    f => { f.props.step.metadata.sourceTrajectoryStepInfo.stepIndex = 3; },
    f => { f.owner.revertToIndex = x => { throw Error('wrong callback ' + x); }; },
    f => { f.summary.status = 2; },
    f => { f.ed.textContent = 'draft restored'; },
    f => { f.view.setAttribute('data-cascade-id', 'other'); },
    f => { f.runtime.cfg.branchEditResend = false; },
  ]) {
    const f = fixture(t);
    f.sandbox.confirm = () => { change(f); return true; };
    f.click();
    await tick();
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.events, []);
  }
});

test('no post-revert writing after navigation, a new draft, teardown, or host rejection', async t => {
  for (const change of [
    f => { f.view.setAttribute('data-cascade-id', 'other'); },
    f => { f.ed.textContent = 'my new draft'; },
    f => { f.summary.status = 2; },
    f => { f.runtime.cfg.branchEditResend = false; f.sync(); f.runtime.cfg.branchEditResend = true; },
    f => { f.api.teardownBranchEdit(); },
    f => { f.view.remove(); },
    f => { f.doc.documentElement.removeAttribute('data-ag-cs-style'); },
    f => { f.doc.hasFocus = () => false; },
    f => { f.doc.activeElement = f.make('input', null, f.body); },
  ]) {
    const f = fixture(t);
    let resolve;
    f.owner.revertToIndex = i => { f.calls.push(i); return new Promise(done => { resolve = done; }); };
    const btn = f.sync();
    f.click(btn); f.click(btn);
    change(f); resolve();
    await tick();
    assert.deepEqual(f.calls, [0]);
    assert.deepEqual(f.events, []);
  }
  const f = fixture(t);
  f.owner.revertToIndex = async i => { throw Error('host rejected ' + i); };
  f.click();
  await tick();
  assert.deepEqual(f.events, []);
  assert.ok(f.doc.querySelector('.ag-cs-branch-edit-notice'));
  f.runtime.cfg.branchEditResend = false;
  assert.equal(f.sync(), null);
  assert.equal(f.doc.querySelector('.ag-cs-branch-edit-notice'), null);
});

test('refreshing an off-by-default feature never scans the store or mounts buttons', t => {
  const f = fixture(t);
  let reads = 0;
  f.runtime.findHostReduxStore = () => { reads++; return null; };
  f.runtime.cfg.branchEditResend = false;
  // Factory captures the reader, so exercise the disabled fast path with a fresh factory.
  f.sandbox.__agCsRuntimeParts[0](f.runtime).syncBranchEditButtons();
  assert.equal(reads, 0);
  assert.equal(f.row.querySelector('.ag-cs-branch-edit'), null);
});

test('a paste that was swallowed is reported, and host-restored text is not pasted twice', async t => {
  const rejected = fixture(t);
  rejected.ed.dispatchEvent = e => { e.defaultPrevented = true; };
  rejected.click();
  await tick();
  assert.deepEqual(rejected.calls, [0]);
  assert.ok(rejected.doc.querySelector('.ag-cs-branch-edit-notice'));
  assert.equal(rejected.ed.textContent, '');
  const restored = fixture(t);
  restored.owner.revertToIndex = i => {
    restored.calls.push(i);
    restored.ed.textContent = text;
    restored.children[0].children.push({ type: 'text', text });
  };
  restored.click();
  await tick();
  assert.deepEqual(restored.calls, [0]);
  assert.deepEqual(restored.events, []);
  assert.equal(restored.doc.querySelector('.ag-cs-branch-edit-notice'), null);
});

test('failed restoration leaves an exact user-downloadable backup only in the original conversation', async t => {
  const f = fixture(t);
  f.ed.dispatchEvent = () => {};
  f.click(); await tick();
  let backup = f.view.querySelector('.ag-cs-branch-recovery');
  assert.ok(backup);
  const saved = [];
  f.sandbox.URL = { createObjectURL(blob) { saved.push(blob); return 'blob:fixture'; }, revokeObjectURL() {} };
  f.sandbox.Blob = Blob;
  const create = f.doc.createElement.bind(f.doc);
  f.doc.createElement = tag => {
    const el = create(tag);
    if (tag === 'a') el.click = () => {};
    return el;
  };
  const save = backup.querySelector('button');
  save.dispatch('click', { isTrusted: false });
  f.view.setAttribute('data-cascade-id', 'other');
  save.dispatch('click', { isTrusted: true });
  f.sync();
  assert.equal(saved.length, 0);
  assert.equal(f.view.querySelector('.ag-cs-branch-recovery'), null);
  f.view.setAttribute('data-cascade-id', cid);
  assert.equal(f.sync(), null, 'do not overwrite an outstanding backup');
  backup = f.view.querySelector('.ag-cs-branch-recovery');
  backup.querySelector('button').dispatch('click', { isTrusted: true });
  assert.equal(await saved[0].text(), text);
  backup.querySelectorAll('button')[1].dispatch('click', { isTrusted: true });
  assert.equal(f.view.querySelector('.ag-cs-branch-recovery'), null);
  assert.ok(f.sync());
});

test('a synchronous focus listener cannot retarget a recycled editor to a second idle conversation', async t => {
  const f = fixture(t);
  f.state.trajectorySummaries.summaries.other = { status: 1 };
  f.ed.focus = () => {
    f.doc.activeElement = f.ed;
    f.view.setAttribute('data-cascade-id', 'other');
  };
  f.click();
  await tick();
  assert.deepEqual(f.calls, [0]);
  assert.deepEqual(f.events, []);
  assert.equal(f.ed.textContent, '');
});

test('the self-contained removal sweep cancels a pending callback even if styling is re-enabled', async t => {
  const f = fixture(t);
  let resolve;
  f.owner.revertToIndex = i => { f.calls.push(i); return new Promise(done => { resolve = done; }); };
  f.click();
  vm.runInNewContext('(' + mount.clearRuntimeDom.toString() + ')()', f.sandbox);
  assert.equal(f.row.querySelector('.ag-cs-branch-edit'), null);
  f.doc.documentElement.setAttribute('data-ag-cs-style', '1');
  resolve(); await tick();
  assert.deepEqual(f.events, []);
});

test('a supported native textarea receives its original multiline value and one input event', async t => {
  const f = fixture(t);
  f.ed.remove();
  const area = f.make('textarea', null, f.card);
  area.value = '';
  area.focus = () => { f.doc.activeElement = area; };
  area.dispatchEvent = e => { f.events.push(e.type); };
  f.sandbox.HTMLTextAreaElement = class { set value(v) { Object.defineProperty(this, 'value', { value: v }); } };
  f.sandbox.Event = class { constructor(type) { this.type = type; } };
  f.click();
  await tick();
  assert.deepEqual(f.calls, [0]);
  assert.equal(area.value, text);
  assert.deepEqual(f.events, ['input']);
});

// ── Live Antigravity host contracts ─────────────────────────────────────────
const textItem = value => ({ $typeName: 'exa.codeium_common_pb.TextOrScopeItem', chunk: { case: 'text', value } });
function deepChain(top, depth, committed = true) {
  const root = { tag: 3, stateNode: {} };
  root.stateNode.current = committed ? root : null;
  let head = root;
  for (let i = 0; i < depth; i++) head = { memoizedProps: {}, return: head };
  top.return = head;
  return root;
}
// Real shape: row host -> ... i=2 { cascadeId, step: CortexStepUserInput } -> ... i=5
// { userStep, userStepIndex } -> conversation view host -> ~276 Fibers -> HostRoot.
// No revertToIndex in the ancestry; the native revert-button's parent owns revertState.
function liveFixture(t, { depth = 276, stepIndex = 4 } = {}) {
  const f = fixture(t);
  const userInput = {
    $typeName: 'exa.cortex_pb.CortexStepUserInput', userResponse: text, query: '',
    items: [textItem(text)], media: [], images: [], artifactComments: [], fileDiffComments: [], fileComments: [],
  };
  const viewHost = { stateNode: f.view, memoizedProps: {} };
  const root = deepChain(viewHost, depth);
  const userStepProps = { userStep: { step: { case: 'userInput', value: userInput } }, userStepIndex: stepIndex };
  const i5 = { memoizedProps: userStepProps, return: viewHost };
  const i4 = { memoizedProps: { className: 'flex' }, return: i5 };
  const i3 = { memoizedProps: {}, return: i4 };
  const stepProps = { cascadeId: cid, step: userInput };
  const i2 = { memoizedProps: stepProps, return: i3 };
  const i1 = { memoizedProps: {}, return: i2 };
  const rowFiber = { stateNode: f.row, memoizedProps: { 'data-testid': 'user-input-step' }, return: i1 };
  f.row.__reactFiber$test = rowFiber;
  const revertCalls = [];
  const revertPreviewState = {
    conversationOnly: true,
    revert() {
      revertCalls.push(arguments.length);
      if (revertPreviewState.removeRow) f.row.remove();
      if (revertPreviewState.restore) { // POb restores c.items into Lexical synchronously.
        f.ed.textContent = text;
        f.children[0].children.push({ type: 'text', text });
      }
    },
    restore: true,
    removeRow: true,
  };
  const previewCalls = [];
  const revertState = { showRevert: true, canRevert: true, openRevertPreview() { previewCalls.push(arguments.length); }, revertPreviewState };
  const revBtn = f.make('button', 'revert-button', f.row);
  const qhd = { memoizedProps: { revertState }, return: rowFiber };
  revBtn.__reactFiber$test = { stateNode: revBtn, memoizedProps: {}, return: qhd };
  return { ...f, userInput, stepProps, userStepProps, revertState, revertPreviewState, revertCalls, previewCalls, revBtn, root, viewHost, rowFiber };
}

test('live Redux entry with a string summary title still reads status from the entry itself', t => {
  const f = fixture(t);
  f.state.trajectorySummaries.summaries[cid] = { summary: 'Fix the parser', status: 1, hasActivity: false };
  assert.ok(f.sync());
  f.state.trajectorySummaries.summaries[cid] = { summary: 'Fix the parser', status: 1, hasActivity: true };
  assert.equal(f.sync(), null);
  f.state.trajectorySummaries.summaries[cid] = { summary: 'Fix the parser', status: 2 };
  assert.equal(f.sync(), null);
  f.state.trajectorySummaries.summaries[cid] = { summary: { status: 1 }, status: 2 };
  assert.ok(f.sync(), 'legacy nested summary object still wins');
});

test('live CortexStepUserInput row under a 276-deep root reverts through revertState.revertPreviewState.revert()', async t => {
  const f = liveFixture(t);
  const target = forkCore.inspectBranchEditTarget(f.row, f.view, cid);
  assert.deepEqual([target?.stepIndex, target?.text, target?.handlerMode], [4, text, 'revertState']);
  assert.equal(target.handler, f.revertPreviewState.revert);
  f.click();
  await tick();
  assert.deepEqual(f.revertCalls, [0], 'invoked with zero arguments');
  assert.deepEqual(f.events, [], 'host-restored Lexical text is not pasted twice');
  assert.equal(f.ed.textContent, text);
  assert.equal(f.doc.querySelector('.ag-cs-branch-edit-notice'), null);
  assert.equal(f.calls.length, 0, 'legacy revertToIndex owner is outside the live ancestry');

  const fill = liveFixture(t);
  fill.revertPreviewState.restore = false;
  fill.click();
  await tick();
  assert.deepEqual(fill.revertCalls, [0]);
  assert.deepEqual(fill.events, ['paste'], 'falls back to one targeted plain-text paste');
  assert.equal(fill.ed.textContent, text);
});

test('live legacy revertToIndex keeps priority and receives the userStepIndex', async t => {
  const f = liveFixture(t);
  f.stepProps.revertToIndex = function (index) { f.calls.push(index); };
  assert.equal(forkCore.inspectBranchEditTarget(f.row, f.view, cid)?.handlerMode, 'index');
  f.click();
  await tick();
  assert.deepEqual(f.calls, [4]);
  assert.deepEqual(f.revertCalls, []);
});

test('live rows with rich items, attachments, comments or an unavailable revert stay unedited', t => {
  for (const change of [
    f => { f.userInput.items.push({ chunk: { case: 'item', value: { uri: 'file:///x' } } }); },
    f => { f.userInput.items = [{ chunk: { case: 'text', value: 1 } }]; },
    f => { f.userInput.items = 'text'; },
    f => { f.userInput.media = [{ mimeType: 'image/png' }]; },
    f => { f.userInput.images = [{}]; },
    f => { f.userInput.artifactComments = [{}]; },
    f => { f.userInput.fileDiffComments = [{}]; },
    f => { f.userInput.fileComments = [{}]; },
    f => { f.userInput.attachments = [{}]; },
    f => { f.userInput.userResponse = 'different'; },
    f => { delete f.userStepProps.userStepIndex; },
    f => { f.userStepProps.userStepIndex = -1; },
    f => { f.userStepProps.userStepIndex = 1.5; },
    f => { f.row.setAttribute('data-step-index', '9'); },
    f => { f.userStepProps.userStep = null; f.stepProps.step = { $typeName: 'exa.cortex_pb.CortexStepPlannerResponse' }; },
    f => { f.stepProps.cascadeId = 'other'; },
    f => { f.revertState.canRevert = false; },
    f => { f.revertState.showRevert = false; },
    f => { f.revertPreviewState.revert = function (i) { return i; }; f.revertState.openRevertPreview = null; },
    f => { delete f.revertState.revertPreviewState; f.revertState.openRevertPreview = null; },
    f => { f.revertPreviewState.conversationOnly = false; f.revertState.openRevertPreview = null; },
    f => { f.revBtn.disabled = true; },
    f => { f.revBtn.setAttribute('aria-disabled', 'true'); },
    f => { f.revBtn.remove(); },
    f => { f.revBtn.__reactFiber$test.return = f.rowFiber; }, // no revertState within reach
    f => { f.root.stateNode.current = null; },
    f => { deepChain(f.viewHost, 1100); }, // HostRoot beyond the walk cap
  ]) {
    const f = liveFixture(t);
    change(f);
    assert.equal(f.sync(), null, change.toString());
    assert.deepEqual(f.revertCalls, []);
  }
});

test('live revert button reads only its committed Fiber; an ambiguous alternate declines', t => {
  const f = liveFixture(t);
  const current = f.revBtn.__reactFiber$test;
  const staleRoot = { tag: 3, stateNode: { current: null } };
  f.revBtn.__reactFiber$test = {
    stateNode: f.revBtn, memoizedProps: {},
    return: { memoizedProps: { revertState: { ...f.revertState, revertPreviewState: { conversationOnly: true, revert() {} } } }, return: staleRoot },
    alternate: current,
  };
  assert.equal(forkCore.inspectBranchEditTarget(f.row, f.view, cid)?.handler, f.revertPreviewState.revert);
  staleRoot.stateNode.current = staleRoot; // both branches look committed
  assert.equal(forkCore.inspectBranchEditTarget(f.row, f.view, cid), null);
});

test('bailed-out Fiber tree sharing one committed HostRoot resolves via parent.child linkage', t => {
  const f = liveFixture(t);
  const currentRow = f.rowFiber;
  for (let p = currentRow; p && p !== f.viewHost; p = p.return) {
    if (p.return) p.return.child = p;
  }
  const staleRow = {
    stateNode: f.row, memoizedProps: { 'data-testid': 'user-input-step' },
    return: { memoizedProps: {}, return: f.viewHost }, // detached from f.viewHost.child
    alternate: currentRow,
  };
  currentRow.alternate = staleRow;
  f.row.__reactFiber$test = staleRow;
  const currentBtn = f.revBtn.__reactFiber$test;
  currentBtn.return.child = currentBtn;
  currentRow.child = currentBtn.return;
  const staleBtn = {
    stateNode: f.revBtn, memoizedProps: {},
    return: { memoizedProps: {}, return: currentRow }, // detached from currentRow.child
    alternate: currentBtn,
  };
  currentBtn.alternate = staleBtn;
  f.revBtn.__reactFiber$test = staleBtn;
  const target = forkCore.inspectBranchEditTarget(f.row, f.view, cid);
  assert.equal(target?.handler, f.revertPreviewState.revert);
  assert.equal(target?.handlerMode, 'revertState');
});

test('conversationOnly !== true opens host openRevertPreview directly without window.confirm, paste, or backup', async t => {
  const f = liveFixture(t);
  f.revertPreviewState.conversationOnly = false;
  const target = forkCore.inspectBranchEditTarget(f.row, f.view, cid);
  assert.equal(target?.handlerMode, 'openPreview');
  assert.equal(target?.handler, f.revertState.openRevertPreview);
  f.click();
  await tick();
  assert.deepEqual(f.previewCalls, [0]);
  assert.deepEqual(f.revertCalls, []);
  assert.deepEqual(f.confirmations, []);
  assert.deepEqual(f.events, []);
  assert.equal(f.view.querySelector('.ag-cs-branch-recovery'), null);
  assert.equal(f.doc.querySelector('.ag-cs-branch-edit-notice'), null);
});

test('host veto on revertState.revert() shows notice without pasting stale draft or creating backup', async t => {
  const f = liveFixture(t);
  f.revertPreviewState.restore = false;
  f.revertPreviewState.removeRow = false; // host vetoed: row stays connected, composer stays empty
  f.click();
  await tick();
  assert.deepEqual(f.revertCalls, [0]);
  assert.deepEqual(f.events, []);
  assert.equal(f.ed.textContent, '');
  assert.equal(f.view.querySelector('.ag-cs-branch-recovery'), null);
  assert.ok(f.doc.querySelector('.ag-cs-branch-edit-notice'));
});
