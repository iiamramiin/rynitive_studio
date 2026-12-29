import { createInterface } from 'node:readline'
const scenario = process.argv[2]
let init = false
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const final = { type: 'agentMessage', id: 'item', phase: 'final_answer', text: 'Public result.' }
const completed = { id: 't1', status: 'completed', items: [final] }
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line)
  const result = (result) => send({ id, result })
  const notify = (method, extra) => send({ method, params: { threadId: 'thread', turnId: 't1', ...extra } })
  if (method === 'initialize') result({})
  if (method === 'initialized') init = true
  if (!init) continue
  if (method === 'thread/start' || method === 'thread/resume') {
    if (scenario === 'models') final.text = method + ' ' + params.model
    result({
      modelProvider: scenario === 'wrong' ? 'other' : 'openai_chatgpt_plan',
      model: params.model,
      approvalPolicy: 'never',
      sandbox: { type: 'readOnly', networkAccess: false },
      thread: { id: 'thread' },
    })
  }
  if (method === 'thread/turns/list') {
    if (params.threadId !== 'thread' || params.itemsView !== 'full') throw Error('wrong read')
    const turn = {
      ...completed,
      itemsView: 'full',
      items: [{ type: 'userMessage', clientId: 'pending' }, final],
    }
    if (scenario === 'read-check' || scenario === 'changed-check') {
      turn.items = [{ ...final, text: scenario === 'read-check' ? final.text : 'Something different.' }]
    }
    if (scenario === 'paged' && !params.cursor)
      result({ data: [{ ...turn, id: 'other', items: [] }], nextCursor: 'next' })
    else {
      if (scenario === 'still-running') turn.status = 'inProgress'
      if (scenario === 'conflict') turn.items[0].clientId = 'different'
      if (scenario === 'nontext') turn.items.push({ type: 'commandExecution' })
      if (scenario === 'partial') turn.itemsView = 'summary'
      result({ data: scenario === 'absent' ? [] : scenario === 'duplicate' ? [turn, turn] : [turn] })
    }
  }
  if (method === 'turn/start') {
    if (scenario === 'chain') {
      const prompt = params.input[0].text
      const role = prompt.split(' (')[0].slice('You are '.length)
      const summary = prompt.includes('Report the outcome, evidence')
      const dependency = summary
        ? 'TEST-8831'
        : { Implementer: 'PLAN-1204', Reviewer: 'RTL-9391', Tester: 'REVIEW-7201' }[role]
      if (dependency && !prompt.includes(dependency)) throw Error('missing dependency')
      final.text = summary
        ? 'SUMMARY-0092'
        : {
            Manager: 'PLAN-1204',
            Implementer: 'RTL-9391',
            Reviewer: 'PASS\nREVIEW-7201',
            Tester: 'TEST-8831',
          }[role]
    }
    if (['recovery', 'read-check', 'changed-check'].includes(scenario)) throw Error('unexpected replay')
    if (scenario === 'disconnect') process.exit(0)
    notify('item/agentMessage/delta', { delta: 'Public', itemId: 'item' })
    result({ turn: { id: 't1' } })
    notify('item/completed', { item: { type: 'reasoning', text: 'hidden' } })
    notify('item/completed', { item: { ...final, id: 'c', phase: 'commentary', text: 'Checking.' } })
    notify('turn/completed', { turn: { ...completed, id: 'other' } })
    if (scenario === 'deny') {
      send({
        id: 43,
        method: 'item/commandExecution/requestApproval',
        params: { threadId: 'thread', turnId: 't1' },
      })
      continue
    }
    notify('item/completed', { item: final })
    const turn =
      scenario === 'limit'
        ? { id: 't1', status: 'failed', error: { message: 'subscription_sharing_usage_limit_exceeded' } }
        : scenario === 'interrupt'
          ? { id: 't1', status: 'interrupted' }
          : { ...completed, items: [] }
    notify('turn/completed', { turn })
  }
}
