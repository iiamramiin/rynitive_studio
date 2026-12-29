import { useEffect } from 'react'
import {
  ReactFlow,
  useReactFlow,
  Handle,
  Background,
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  MarkerType,
  Controls,
  type NodeProps,
  type EdgeProps,
  type Edge,
  type Node,
} from '@xyflow/react'
import {
  CircuitBoard,
  CodeXml,
  ScanSearch,
  FlaskConical,
  UserRound,
  Boxes,
  Cpu,
  FileText,
  ListChecks,
} from 'lucide-react'
import { edges, statusOf, type Entry, type Config, type Run } from '../src/domain.ts'
import { compile, jobs, mainJob, stepsOf, type Job } from '../src/plan.ts'
import type { CSSProperties } from 'react'
export const clock = (t: string) => new Date(t).toLocaleTimeString('en-GB', { hour12: false })
type Kind = Job | 'you' | 'rtlgym'
const palette: Record<Kind, [typeof CircuitBoard, string]> = {
  plan: [CircuitBoard, '#a997ff'],
  design: [CodeXml, '#52d5ba'],
  review: [ScanSearch, '#69afff'],
  verification: [FlaskConical, '#edaf60'],
  documentation: [FileText, '#c3d17a'],
  summary: [ListChecks, '#a997ff'],
  custom: [Boxes, '#ed87ae'],
  you: [UserRound, '#a1b2c7'],
  rtlgym: [Cpu, '#7ad7ff'],
}
export const kindOf = (c: Config, id: string): Kind => (id === 'you' || id === 'rtlgym' ? id : mainJob(c, id))
export function Icon({ job, size = 18 }: { job: Kind; size?: number }) {
  const [Glyph, tone] = palette[job]
  return (
    <span className="glyph" style={{ '--tone': tone } as CSSProperties}>
      <Glyph size={size} />
    </span>
  )
}
type AgentNode = Node<
  { title: string; role: string; duties: string; kind: Kind; status: string; chosen: boolean },
  'agent'
>
const directions = { t: Position.Top, b: Position.Bottom, l: Position.Left, r: Position.Right }
// Keep handle geometry when streamed snapshots replace controlled node data.
const measured = { width: 216, height: 98 }
const handles = Object.entries(directions).flatMap(([key, position]) =>
  (['target', 'source'] as const).map((type) => ({
    type,
    position,
    id: type + key,
    x: key === 'l' ? 0 : key === 'r' ? 216 : 108,
    y: key === 't' ? 0 : key === 'b' ? 98 : 49,
  })),
)
function Card({ data: d }: NodeProps<AgentNode>) {
  return (
    <div
      className={'node ' + d.status + (d.chosen ? ' chosen' : '')}
      title={[d.title, d.role, d.duties].filter(Boolean).join(' • ')}
    >
      {Object.entries(directions).flatMap(([k, v]) =>
        ['target', 'source'].map((t) => (
          <Handle key={t + k} type={t as 'target' | 'source'} id={t + k} position={v} />
        )),
      )}
      <div className="node-line">
        <Icon job={d.kind} size={22} />
        <div>
          <b>{d.title}</b>
          <small>{d.role}</small>
        </div>
      </div>
      <div className="node-bottom">
        <span className={'dot ' + d.status} />
        {d.status}
        <span className="node-track" />
      </div>
    </div>
  )
}
type Link = Edge<{ event?: Entry; count: number; pick: (n: number) => void; highlight: boolean }, 'link'>
function Arrow({ sourceX: x, sourceY: y, targetX: a, targetY: b, style, markerEnd, data }: EdgeProps<Link>) {
  const e = data?.event
  const v = Math.hypot(b - y, a - x) || 1,
    off = e ? (b === y ? 34 : 24) : 0
  const cx = (x + a) / 2 - ((b - y) / v) * off,
    cy = (y + b) / 2 + ((a - x) / v) * off
  const t = b === y ? 0.5 : 0.68,
    at = (s: number, c: number, end: number) => (1 - t) ** 2 * s + 2 * (1 - t) * t * c + t * t * end
  return (
    <>
      <BaseEdge
        path={'M' + x + ',' + y + ' Q' + cx + ',' + cy + ' ' + a + ',' + b}
        style={style}
        markerEnd={markerEnd}
      />
      {e && (
        <EdgeLabelRenderer>
          <button
            className={'stamp nodrag nopan ' + e.type + (data.highlight ? ' highlight' : '')}
            style={{
              transform: 'translate(-50%,-50%) translate(' + at(x, cx, a) + 'px,' + at(y, cy, b) + 'px)',
            }}
            title={'#' + e.seq + ' ' + e.type + ' · ' + data.count + ' on this route'}
            onClick={() => data.pick(e.seq)}
          >
            {clock(e.time)}
            {data.count > 1 && <strong>×{data.count}</strong>}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
const fit = { padding: '6%' as const, maxZoom: 1.25 }
function AutoFit() {
  const { fitView } = useReactFlow()
  useEffect(() => {
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        void fitView(fit)
      })
    })
    observer.observe(document.querySelector('.canvas')!)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [fitView])
  return null
}
const nodeTypes = { agent: Card },
  edgeTypes = { link: Arrow }
export function Graph({
  config: c,
  run: r,
  agent,
  seq,
  select,
  pick,
}: {
  config: Config
  run?: Run
  agent?: string
  seq?: number
  select: (a: string) => void
  pick: (s: number) => void
}) {
  const plan = compile(c)
  // The first agent sits on top next to you. The others follow in the order they start.
  const team = c.steps
    ? [...new Set(plan.flatMap((s) => (s.job === 'check' ? [] : [s.agent])))].map((id) =>
        c.agents.find((a) => a.id === id)!,
      )
    : c.agents
  const top = plan[0].agent
  const specialists = team.filter((a) => a.id !== top)
  if (c.verification && !c.steps)
    specialists.push(
      ...specialists.splice(
        specialists.findIndex((a) => mainJob(c, a.id) === 'design'),
        1,
      ),
    )
  const cols = Math.max(3, specialists.length)
  const nodes: AgentNode[] = [
    { id: 'you', name: 'You + app', role: 'Local workspace' },
    ...team,
    ...(c.verification
      ? [{ id: 'rtlgym', name: 'RTLGym', role: r?.mode === 'demo' ? 'Simulated checks' : 'Local verifier' }]
      : []),
  ].map((a) => {
    const i = specialists.findIndex((b) => b.id === a.id)
    return {
      id: a.id,
      type: 'agent',
      measured,
      handles,
      position: {
        x:
          a.id === 'rtlgym'
            ? (cols - 1) * 318
            : i < 0
              ? (cols - 1) * 159 - (a.id === 'you' ? 318 : 0)
              : i * 318,
        y: i < 0 ? 0 : 253,
      },
      data: {
        title: a.name,
        role: a.role,
        duties: stepsOf(c, a.id)
          .map((s) => jobs[s.job])
          .join(', '),
        kind: kindOf(c, a.id),
        status: a.id === 'you' ? 'local' : statusOf(r, a.id),
        chosen: a.id === agent,
      },
    }
  })
  const groups = new Map<string, Entry[]>()
  const host = (id: string) => (id === 'app' ? 'you' : id)
  for (const e of edges(r?.events ?? [])) {
    const key = host(e.from) + '/' + host(e.to)
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  if (!r && c.steps) {
    const owner = (id: string) => plan.find((s) => s.id === id)!.agent
    for (const s of plan) {
      for (const from of s.after.length ? s.after.map(owner) : ['you'])
        if (from !== s.agent) groups.set(from + '/' + s.agent, [])
      if (!plan.some((x) => x.after.includes(s.id))) groups.set(s.agent + '/you', [])
    }
  } else if (!r) {
    const submitter = plan.find((s) => s.job === 'check')?.after[0]
    if (submitter) groups.set(submitter + '/rtlgym', [])
    for (const a of c.agents)
      for (const d of a.id === top ? ['you'] : a.after)
        groups.set((d === submitter ? 'rtlgym' : d) + '/' + a.id, [])
  }
  const links: Link[] = [...groups].map(([key, list]) => {
    const [source, target] = key.split('/')
    const s = nodes.find((n) => n.id === source)!,
      d = nodes.find((n) => n.id === target)!
    const horizontal = s.position.y === d.position.y
    const direction = horizontal
      ? s.position.x < d.position.x
        ? 'rl'
        : 'lr'
      : s.position.y < d.position.y
        ? 'bt'
        : 'tb'
    const e = list.find((x) => x.seq === seq) ?? list.at(-1)
    const color = !e ? '#526274' : e.type === 'handoff' || e.type === 'submit' ? '#9e8dec' : '#45ccb1'
    const highlight = !!e && e.seq === seq
    return {
      id: key,
      source,
      target,
      type: 'link',
      sourceHandle: 'source' + direction[0],
      targetHandle: 'target' + direction[1],
      data: { event: e, count: list.length, pick, highlight },
      style: { stroke: color, strokeWidth: highlight ? 3 : 1.7, strokeDasharray: e ? undefined : '5 5' },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      animated: r?.status === 'running' && e === edges(r.events).at(-1),
    }
  })
  return (
    <ReactFlow<AgentNode, Link>
      nodes={nodes}
      edges={links}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      key={nodes.map((n) => n.id).join(',')}
      fitView
      fitViewOptions={fit}
      minZoom={0.25}
      maxZoom={2}
      className={c.verification ? 'dark bench-map' : 'dark'}
      nodesConnectable={false}
      nodesDraggable={false}
      elementsSelectable={false}
      deleteKeyCode={null}
      onNodeClick={(_, n) => select(n.id)}
      onEdgeClick={(_, l) => l.data?.event && pick(l.data.event.seq)}
    >
      <Background gap={20} size={1.1} color="#304050" />
      <AutoFit />
      <Controls
        position={c.verification ? 'top-left' : 'top-right'}
        fitViewOptions={fit}
        showInteractive={false}
        orientation="horizontal"
      />
    </ReactFlow>
  )
}
