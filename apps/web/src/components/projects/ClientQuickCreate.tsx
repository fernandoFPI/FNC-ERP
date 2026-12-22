// Two small dialogs for the project form's client picker (playbook #189): add a client, and add a contact to the
// chosen client, without leaving the form. They ask only for the basics; the rest is edited on the Clients page.
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation } from '@apollo/client'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { CREATE_CLIENT, CREATE_CLIENT_CONTACT } from '../../graphql/clients'
import { Modal } from '../ui/Modal'
import { Input } from '../ui/Input'
import { ActionButton } from '../ui/ActionButton'
import { findDuplicateClient, type ClientContactRecord, type ClientRecord } from '../../lib/clients'

const empty = (s: string) => (s.trim() === '' ? undefined : s.trim())

interface ClientModalProps {
  open: boolean
  onClose: () => void
  /** The clients already known, to say a name is taken while it is being typed. */
  clients: readonly ClientRecord[]
  onCreated: (client: ClientRecord) => void
  /** The person chose the client that already has the name instead of making a second. */
  onUseExisting: (client: ClientRecord) => void
}

export function ClientQuickCreateModal({
  open,
  onClose,
  clients,
  onCreated,
  onUseExisting,
}: ClientModalProps) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [createClient, { loading }] = useMutation(CREATE_CLIENT)
  const [form, setForm] = useState({ name: '', legalName: '', address: '', phone: '', email: '' })
  useEffect(() => {
    if (open) setForm({ name: '', legalName: '', address: '', phone: '', email: '' })
  }, [open])

  const dup = findDuplicateClient(form.name, clients)
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
  }

  const save = async () => {
    try {
      const res = await createClient({
        variables: {
          input: {
            name: form.name.trim(),
            legalName: empty(form.legalName),
            address: empty(form.address),
            phone: empty(form.phone),
            email: empty(form.email),
          },
        },
      })
      const created = (res.data as { createClient?: ClientRecord } | null | undefined)?.createClient
      if (created) {
        addToast({ type: 'success', message: t('proj.clients.saved') })
        onCreated(created)
      }
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('proj.clients.newClientTitle')}
      size="md"
      footer={
        <>
          <ActionButton variant="outline" disabled={loading} onClick={onClose}>
            {t('proj.clients.cancel')}
          </ActionButton>
          <ActionButton
            variant="solid"
            loading={loading}
            disabled={loading || form.name.trim() === '' || dup !== null}
            onClick={() => void save()}
          >
            {t('proj.clients.save')}
          </ActionButton>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ fontSize: '12px', color: theme.textSecondary }}>
          {t('proj.clients.quickHint')}
        </div>
        <Input field label={t('proj.clients.name')} value={form.name} onChange={set('name')} />
        {dup && (
          <div
            role="alert"
            style={{
              border: `1px solid ${theme.warning}`,
              borderRadius: '10px',
              padding: '10px 12px',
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
                  onUseExisting(dup)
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
        />
        <Input
          field
          label={t('proj.clients.address')}
          value={form.address}
          onChange={set('address')}
        />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '12px',
          }}
        >
          <Input field label={t('proj.clients.phone')} value={form.phone} onChange={set('phone')} />
          <Input field label={t('proj.clients.email')} value={form.email} onChange={set('email')} />
        </div>
      </div>
    </Modal>
  )
}

interface ContactModalProps {
  open: boolean
  onClose: () => void
  client: ClientRecord | null
  onCreated: (contact: ClientContactRecord) => void
}

export function ContactQuickCreateModal({ open, onClose, client, onCreated }: ContactModalProps) {
  const { t } = useTranslation()
  const addToast = useToastStore((s) => s.addToast)
  const [createContact, { loading }] = useMutation(CREATE_CLIENT_CONTACT)
  const [form, setForm] = useState({ name: '', role: '', email: '', phone: '' })
  useEffect(() => {
    if (open) setForm({ name: '', role: '', email: '', phone: '' })
  }, [open])
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
  }

  const save = async () => {
    if (!client) return
    try {
      const res = await createContact({
        variables: {
          clientId: client.id,
          input: {
            name: form.name.trim(),
            role: empty(form.role),
            email: empty(form.email),
            phone: empty(form.phone),
          },
        },
      })
      const created = (res.data as { createClientContact?: ClientContactRecord } | null | undefined)
        ?.createClientContact
      if (created) {
        addToast({ type: 'success', message: t('proj.clients.contactSaved') })
        onCreated(created)
      }
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={client ? t('proj.clients.newContactFor', { client: client.name }) : ''}
      size="md"
      footer={
        <>
          <ActionButton variant="outline" disabled={loading} onClick={onClose}>
            {t('proj.clients.cancel')}
          </ActionButton>
          <ActionButton
            variant="solid"
            loading={loading}
            disabled={loading || form.name.trim() === '' || !client}
            onClick={() => void save()}
          >
            {t('proj.clients.saveContact')}
          </ActionButton>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <Input
          field
          label={t('proj.clients.contactName')}
          value={form.name}
          onChange={set('name')}
        />
        <Input
          field
          label={t('proj.clients.contactRole')}
          value={form.role}
          onChange={set('role')}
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
            label={t('proj.clients.contactEmail')}
            value={form.email}
            onChange={set('email')}
          />
          <Input
            field
            label={t('proj.clients.contactPhone')}
            value={form.phone}
            onChange={set('phone')}
          />
        </div>
      </div>
    </Modal>
  )
}
