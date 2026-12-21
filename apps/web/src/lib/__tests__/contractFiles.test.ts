import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  CONTRACT_FILE_MAX_BYTES,
  CONTRACT_FILES_OPEN_STATUSES,
  contractFilesOpen,
} from '../contractFiles'

// The server (services/gateway/src/lib/contractFiles.ts) judges the same rules and is the authority; these copies are
// pinned to it so the page never offers an Attach button the server would refuse.
const server = fs.readFileSync(
  path.resolve(__dirname, '../../../../../services/gateway/src/lib/contractFiles.ts'),
  'utf8',
)

describe('which contracts take files', () => {
  it('a draft or active contract does; anything else, a status added later included, does not', () => {
    expect(contractFilesOpen('draft')).toBe(true)
    expect(contractFilesOpen('active')).toBe(true)
    for (const s of ['completed', 'cancelled', 'suspended', ''])
      expect(contractFilesOpen(s), s).toBe(false)
  })

  it('is the same list as the server’s', () => {
    const m = /CONTRACT_FILES_OPEN_STATUSES = \[([^\]]*)\] as const/.exec(server)
    expect(m, 'the server lists its open statuses').not.toBeNull()
    const listed = (m?.[1] ?? '')
      .split(',')
      .map((x) => x.trim().replace(/'/g, ''))
      .filter(Boolean)
    expect([...CONTRACT_FILES_OPEN_STATUSES]).toEqual(listed)
  })

  it('has the same size limit as the server', () => {
    const m = /CONTRACT_FILE_MAX_BYTES = (\d+) \* 1024 \* 1024/.exec(server)
    expect(Number(m?.[1]) * 1024 * 1024).toBe(CONTRACT_FILE_MAX_BYTES)
  })
})
