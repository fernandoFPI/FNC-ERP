// How the Clients pages are reachable (playbook #189), pinned at the source: the router and the sidebar are big files with
// no render harness. Booleans with a message, so a failure does not print a whole file.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// Whitespace and trailing commas are squashed, so a formatter re-wrapping a line does not fail a pin.
const squash = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/,\s*([}\]])/g, ' $1')
    .replace(/\s+/g, ' ')
const read = (rel: string) => squash(fs.readFileSync(path.resolve(__dirname, rel), 'utf8'))
const router = read('../../../../router/index.tsx')
const sidebar = read('../../../../components/shell/Sidebar.tsx')
const has = (source: string, needle: string) => source.includes(squash(needle))
const at = (needle: string) => router.indexOf(squash(needle))

describe('routes', () => {
  it('the list needs Clients view, a new client and its edit page need Manage Clients', () => {
    expect(has(router, "path: 'clients', element: withPerm('projects.clients.view', <ClientsPage />)")).toBe(true)
    expect(
      has(router, "path: 'clients/new', element: withPerm('projects.clients.edit', <ClientForm />, 'edit')"),
    ).toBe(true)
    expect(has(router, "path: 'clients/:id', element: withPerm('projects.clients.view', <ClientForm />)")).toBe(true)
  })

  it('are declared before the project ":id" route, which would otherwise read "clients" as a project', () => {
    const idRoute = at("{ path: ':id', element: withSuspense(<ProjectDetail />) }")
    expect(idRoute).toBeGreaterThan(-1)
    for (const route of ["path: 'clients',", "path: 'clients/new',", "path: 'clients/:id',"]) {
      expect(at(route), route).toBeGreaterThan(-1)
      expect(at(route), route).toBeLessThan(idRoute)
    }
  })
})

describe('sidebar', () => {
  it('has Clients under Projects, shown to whoever may view the list', () => {
    expect(
      has(sidebar, "{ label: 'Clients', path: '/projects/clients', permKeys: ['projects.clients.view'] }"),
    ).toBe(true)
  })
})
