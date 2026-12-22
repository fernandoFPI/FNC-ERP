// ProjectDetail.tsx has no render harness, so how the Team tab wires the "is the team ready?" question (playbook #191)
// is pinned here at the source; the question itself is tested by components/projects/__tests__/TeamReadyPrompt.test.tsx.
// Booleans with a message on purpose: `expect(src).toContain(...)` would print the whole file when it fails.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')
const norm = (s: string) => s.replace(/\s+/g, ' ')

describe('the Team tab asks whether the team is ready', () => {
  const at = src.indexOf('<TeamReadyPrompt')
  const block = at > -1 ? norm(src.slice(at, src.indexOf('/>', at) + 2)) : ''

  it('draws the question inside the Team tab, above its member list', () => {
    expect(at, 'TeamReadyPrompt is used').toBeGreaterThan(-1)
    const teamStart = src.indexOf("{key === 'team' &&")
    const list = src.indexOf('<TeamTab', teamStart)
    expect(teamStart, 'the Team tab block').toBeGreaterThan(-1)
    expect(list, 'the Team tab component').toBeGreaterThan(teamStart)
    expect(at > teamStart && at < list, 'between the start of the Team tab and <TeamTab').toBe(
      true,
    )
  })

  it("gives it this project, its status and phase, and the live team's size", () => {
    expect(block.includes('projectId={p.id}'), 'this project').toBe(true)
    expect(block.includes('status={p.status}'), 'its status').toBe(true)
    expect(block.includes('phase={phase}'), 'its phase').toBe(true)
    expect(block.includes('teamCount={liveTeam.length}'), 'the team as loaded on the page').toBe(
      true,
    )
  })

  it('is only offered to someone who may edit Bidding, the right Start Scope Review needs', () => {
    expect(block.includes('canAct={canEdit.bidding}'), 'the bidding edit capability').toBe(true)
  })

  it("hands over the project's own schedule and reloads the project when it starts", () => {
    for (const f of ['siteVisitDate', 'siteVisitTime', 'questionDate', 'questionTime'])
      expect(block.includes(`${f}: p.${f}`), `${f} comes from the project`).toBe(true)
    expect(block.includes('onStarted={() => { void refetch() }}'), 'refetches the project').toBe(
      true,
    )
  })
})
