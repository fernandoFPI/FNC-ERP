// Projects > Clients > a client: new, or edit with its contacts (playbook #189). One page for both, like Edit Project.
// Typing a name that another active client already has says so at once (the server and the database refuse it too).
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@apollo/client'
import {
  CLIENTS_QUERY,
  CLIENT_QUERY,
  CREATE_CLIENT,
  CREATE_CLIENT_CONTACT,
  UPDATE_CLIENT,
  UPDATE_CLIENT_CONTACT,
} from '../../../graphql/clients'
import { useTheme } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'
import { usePermission } from '../../../hooks/usePermission'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Card } from '../../../components/ui/Card'
import { Input } from '../../../components/ui/Input'
import { Textarea } from '../../../components/ui/Textarea'
import { Checkbox } from '../../../components/ui/Checkbox'
import { ActionButton } from '../../../components/ui/ActionButton'
import { Badge } from '../../../components/ui/Badge'
import {
  findDuplicateClient,
  type ClientContactRecord,
  type ClientRecord,
} from '../../../lib/clients'

interface FormState {
  name: string
  legalName: string
  taxId: string
  address: string
  city: string
  countryCode: string
  phone: string
  email: string
  notes: string
  isActive: boolean
}
const BLANK: FormState = {
  name: '',
  legalName: '',
  taxId: '',
  address: '',
  city: '',
  countryCode: '',
  phone: '',
  email: '',
  notes: '',
  isActive: true,
}

const fromClient = (c: ClientRecord): FormState => ({
  name: c.name,
  legalName: c.legalName ?? '',
  taxId: c.taxId ?? '',
  address: c.address ?? '',
  city: c.city ?? '',
  countryCode: c.countryCode ?? '',
  phone: c.phone ?? '',
  email: c.email ?? '',
  notes: c.notes ?? '',
  isActive: c.isActive,
})

const TEXT_KEYS = [
  'name',
  'legalName',
  'taxId',
  'address',
  'city',
  'countryCode',
  'phone',
  'email',
  'notes',
] as const

export default function ClientForm() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const { id } = useParams()
  const isEdit = !!id
  const { can } = usePermission()
  const canEdit = can('projects.clients.edit', 'edit')
  const addToast = useToastStore((s) => s.addToast)

  const { data } = useQuery<{ client: ClientRecord | null }>(CLIENT_QUERY, {
    variables: { id: id ?? '' },
    skip: !isEdit,
    fetchPolicy: 'cache-and-network',
  })
  const { data: listData } = useQuery<{ clients: ClientRecord[] }>(CLIENTS_QUERY, {
    variables: { includeInactive: false },
    fetchPolicy: 'cache-and-network',
  })
  const client = data?.client ?? null

  const [form, setForm] = useState<FormState>(BLANK)
  useEffect(() => {
    if (client) setForm(fromClient(client))
  }, [client])

  const [createClient, { loading: creating }] = useMutation(CREATE_CLIENT)
  const [updateClient, { loading: updating }] = useMutation(UPDATE_CLIENT)
  const saving = creating || updating

  const dup = findDuplicateClient(form.name, listData?.clients ?? [], id)
  const set =
    (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setForm((f) => ({ ...f, [key]: e.target.value }))
    }

  const save = async () => {
    try {
      if (isEdit && client) {
        // Only what changed is sent (a key left out is unchanged; '' clears an optional text).
        const initial = fromClient(client)
        const input: Record<string, unknown> = {}
        for (const k of TEXT_KEYS) if (form[k] !== initial[k]) input[k] = form[k]
        if (form.isActive !== initial.isActive) input.isActive = form.isActive
        if (Object.keys(input).length === 0) return
        await updateClient({ variables: { id, input } })
        addToast({ type: 'success', message: t('proj.clients.saved') })
      } else {
        const input: Record<string, unknown> = { name: form.name.trim() }
        for (const k of TEXT_KEYS)
          if (k !== 'name' && form[k].trim() !== '') input[k] = form[k].trim()
        const res = await createClient({ variables: { input } })
        const created = (res.data as { createClient?: ClientRecord } | null | undefined)
          ?.createClient
        addToast({ type: 'success', message: t('proj.clients.saved') })
        navigate(created ? `/projects/clients/${created.id}` : '/projects/clients')
      }
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const changed = client
    ? TEXT_KEYS.some((k) => form[k] !== fromClient(client)[k]) || form.isActive !== client.isActive
    : form.name.trim() !== ''
  const canSave = canEdit && changed && form.name.trim() !== '' && dup === null && !saving

  return (
    <div style={{ padding: '24px', margin: '0 auto', maxWidth: '1200px' }}>
      <PageHeader
        title={isEdit ? (client?.name ?? t('proj.clients.edit')) : t('proj.clients.newClientTitle')}
        subtitle={isEdit ? t('proj.clients.edit') : undefined}
        backPath="/projects/clients"
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: '16px',
          marginTop: '20px',
          alignItems: 'start',
        }}
      >
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px' }}>
            <Input
              field
              label={t('proj.clients.name')}
              value={form.name}
              onChange={set('name')}
              readOnly={!canEdit}
            />
            {dup && (
              <div
                role="alert"
                style={{
                  border: `1px solid ${theme.warning}`,
                  borderRadius: '10px',
                  padding: '12px 14px',
                  fontSize: '13px',
                  color: theme.textPrimary,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <span>{t('proj.clients.duplicateText', { name: dup.name })}</span>
                <div>
                  <ActionButton
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      navigate(`/projects/clients/${dup.id}`)
                    }}
                  >
                    {t('proj.clients.duplicateOpen', { name: dup.name })}
                  </ActionButton>
                </div>
              </div>
            )}
            <Input
              field
              label={t('proj.clients.legalName')}
              value={form.legalName}
              onChange={set('legalName')}
              readOnly={!canEdit}
            />
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: '12px',
              }}
            >
              <Input
                field
                label={t('proj.clients.taxId')}
                value={form.taxId}
                onChange={set('taxId')}
                readOnly={!canEdit}
              />
              <Input
                field
                label={t('proj.clients.country')}
                value={form.countryCode}
                onChange={set('countryCode')}
                readOnly={!canEdit}
              />
            </div>
            <Input
              field
              label={t('proj.clients.address')}
              value={form.address}
              onChange={set('address')}
              readOnly={!canEdit}
            />
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: '12px',
              }}
            >
              <Input
                field
                label={t('proj.clients.city')}
                value={form.city}
                onChange={set('city')}
                readOnly={!canEdit}
              />
              <Input
                field
                label={t('proj.clients.phone')}
                value={form.phone}
                onChange={set('phone')}
                readOnly={!canEdit}
              />
            </div>
            <Input
              field
              label={t('proj.clients.email')}
              value={form.email}
              onChange={set('email')}
              readOnly={!canEdit}
            />
            <Textarea
              field
              label={t('proj.clients.notes')}
              value={form.notes}
              onChange={set('notes')}
              rows={3}
              readOnly={!canEdit}
            />
            {isEdit && (
              <Checkbox
                label={t('proj.clients.active')}
                checked={form.isActive}
                disabled={!canEdit}
                onChange={(v) => {
                  setForm((f) => ({ ...f, isActive: v }))
                }}
              />
            )}
            {canEdit && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <ActionButton
                  variant="solid"
                  loading={saving}
                  disabled={!canSave}
                  onClick={() => void save()}
                >
                  {saving ? t('proj.clients.saving') : t('proj.clients.save')}
                </ActionButton>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <ContactsPanel client={isEdit ? client : null} canEdit={canEdit} />
        </Card>
      </div>
    </div>
  )
}

// ── Contacts ────────────────────────────────────────────────────────────────────────────────────────────────────

interface ContactForm {
  name: string
  role: string
  email: string
  phone: string
}
const NO_CONTACT: ContactForm = { name: '', role: '', email: '', phone: '' }

function ContactsPanel({ client, canEdit }: { client: ClientRecord | null; canEdit: boolean }) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [createContact, { loading: creating }] = useMutation(CREATE_CLIENT_CONTACT, {
    refetchQueries: [CLIENT_QUERY],
  })
  const [updateContact, { loading: updating }] = useMutation(UPDATE_CLIENT_CONTACT, {
    refetchQueries: [CLIENT_QUERY],
  })
  // null = closed, 'new' = adding, an id = editing that contact
  const [editing, setEditing] = useState<string | null>(null)
  const [form, setForm] = useState<ContactForm>(NO_CONTACT)
  const busy = creating || updating

  if (!client) {
    return (
      <div style={{ padding: '4px' }}>
        <div style={{ fontSize: '16px', fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.clients.contacts')}
        </div>
        <div
          style={{
            fontSize: '13px',
            color: theme.textSecondary,
            marginTop: '8px',
            lineHeight: 1.5,
          }}
        >
          {t('proj.clients.contactsHint')}
        </div>
      </div>
    )
  }

  const contacts = client.contacts ?? []
  const open = (k: ClientContactRecord | null) => {
    setEditing(k ? k.id : 'new')
    setForm(
      k
        ? { name: k.name, role: k.role ?? '', email: k.email ?? '', phone: k.phone ?? '' }
        : NO_CONTACT,
    )
  }
  const setField = (key: keyof ContactForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
  }

  const save = async () => {
    try {
      if (editing === 'new') {
        const input: Record<string, unknown> = { name: form.name.trim() }
        for (const k of ['role', 'email', 'phone'] as const)
          if (form[k].trim() !== '') input[k] = form[k].trim()
        await createContact({ variables: { clientId: client.id, input } })
      } else if (editing) {
        await updateContact({ variables: { id: editing, input: { ...form } } })
      }
      addToast({ type: 'success', message: t('proj.clients.contactSaved') })
      setEditing(null)
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const toggle = async (k: ClientContactRecord) => {
    try {
      await updateContact({ variables: { id: k.id, input: { isActive: !k.isActive } } })
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '4px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <div style={{ fontSize: '16px', fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.clients.contacts')}
        </div>
        {canEdit && editing === null && (
          <ActionButton
            variant="outline"
            size="sm"
            onClick={() => {
              open(null)
            }}
          >
            {t('proj.clients.addContact')}
          </ActionButton>
        )}
      </div>

      {contacts.length === 0 && editing === null && (
        <div style={{ fontSize: '13px', color: theme.textSecondary }}>
          {t('proj.clients.noContacts')}
        </div>
      )}

      {contacts.map((k) => (
        <div
          key={k.id}
          data-testid="client-contact"
          style={{
            border: `1px solid ${theme.border}`,
            borderRadius: '10px',
            padding: '10px 12px',
            display: 'flex',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            opacity: k.isActive ? 1 : 0.6,
          }}
        >
          <div>
            <div style={{ fontWeight: 600, color: theme.textPrimary }}>
              {k.name}{' '}
              {!k.isActive && <Badge variant="neutral">{t('proj.clients.inactive')}</Badge>}
            </div>
            <div style={{ fontSize: '12px', color: theme.textSecondary }}>
              {[k.role, k.email, k.phone].filter(Boolean).join(' · ') || '—'}
            </div>
          </div>
          {canEdit && (
            <div style={{ display: 'flex', gap: '6px' }}>
              <ActionButton
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  open(k)
                }}
              >
                {t('proj.clients.edit')}
              </ActionButton>
              <ActionButton
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void toggle(k)}
              >
                {k.isActive ? t('proj.clients.deactivate') : t('proj.clients.reactivate')}
              </ActionButton>
            </div>
          )}
        </div>
      ))}

      {editing !== null && (
        <div
          data-testid="contact-editor"
          style={{
            border: `1px solid ${theme.border}`,
            borderRadius: '10px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <Input
            field
            label={t('proj.clients.contactName')}
            value={form.name}
            onChange={setField('name')}
          />
          <Input
            field
            label={t('proj.clients.contactRole')}
            value={form.role}
            onChange={setField('role')}
          />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: '10px',
            }}
          >
            <Input
              field
              label={t('proj.clients.contactEmail')}
              value={form.email}
              onChange={setField('email')}
            />
            <Input
              field
              label={t('proj.clients.contactPhone')}
              value={form.phone}
              onChange={setField('phone')}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <ActionButton
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setEditing(null)
              }}
            >
              {t('proj.clients.cancel')}
            </ActionButton>
            <ActionButton
              variant="solid"
              size="sm"
              loading={busy}
              disabled={busy || form.name.trim() === ''}
              onClick={() => void save()}
            >
              {t('proj.clients.saveContact')}
            </ActionButton>
          </div>
        </div>
      )}
    </div>
  )
}
