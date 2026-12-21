// The Client card of the project form (playbook #189): pick the client from the shared list and its details fill in
// by themselves; pick one of its contacts. A client that is not in the list yet is added once, here, and is there for
// every later project. The server fills the project's saved client name and contact from the chosen client, so the
// form sends only the two ids.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@apollo/client'
import { useTheme } from '../../theme/ThemeContext'
import { CLIENTS_QUERY } from '../../graphql/clients'
import { SearchableSelect } from '../ui/SearchableSelect'
import { ActionButton } from '../ui/ActionButton'
import { ClientQuickCreateModal, ContactQuickCreateModal } from './ClientQuickCreate'
import {
  orDash,
  phoneAndEmail,
  pickableClients,
  pickableContacts,
  type ClientContactRecord,
  type ClientRecord,
} from '../../lib/clients'

export interface ClientChoice {
  clientId: string
  contactId: string
}

interface Props {
  value: ClientChoice
  onChange: (next: ClientChoice) => void
  /** What the project says today when it is not linked (the text typed before the list existed). */
  typedName?: string
  typedContact?: string
  /** May this person add a client or a contact from here? (The server checks again.) */
  canCreate: boolean
}

export function ClientPicker({ value, onChange, typedName, typedContact, canCreate }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { data, error, refetch } = useQuery<{ clients: ClientRecord[] }>(CLIENTS_QUERY, {
    variables: { includeInactive: true },
    fetchPolicy: 'cache-and-network',
  })
  const [clientModal, setClientModal] = useState(false)
  const [contactModal, setContactModal] = useState(false)

  const clients = data?.clients ?? []
  const client = clients.find((c) => c.id === value.clientId) ?? null
  const contacts = pickableContacts(client, value.contactId)
  const contact: ClientContactRecord | null = contacts.find((k) => k.id === value.contactId) ?? null

  const detail = (label: string, text: string | null | undefined) => (
    <div>
      <div style={{ fontSize: '12px', color: theme.textSecondary }}>{label}</div>
      <div
        style={{
          fontSize: '14px',
          fontWeight: 600,
          color: theme.textPrimary,
          overflowWrap: 'anywhere',
        }}
      >
        {text?.trim() ? text : '—'}
      </div>
    </div>
  )

  const select = async (clientId: string, contactId = '') => {
    await refetch()
    onChange({ clientId, contactId })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 280px' }}>
          <SearchableSelect
            field
            label={t('proj.clients.pickerLabel')}
            value={value.clientId}
            placeholder={t('proj.clients.pickerPlaceholder')}
            onChange={(v) => {
              onChange({ clientId: v, contactId: '' })
            }}
            options={[
              { value: '', label: t('proj.clients.pickerNone') },
              ...pickableClients(clients, value.clientId).map((c) => ({
                value: c.id,
                label: c.name,
              })),
            ]}
          />
        </div>
        {canCreate && (
          <ActionButton
            variant="outline"
            onClick={() => {
              setClientModal(true)
            }}
          >
            {t('proj.clients.newClient')}
          </ActionButton>
        )}
      </div>

      {error && (
        <div role="alert" style={{ fontSize: '12px', color: theme.danger }}>
          {t('proj.clients.loadFailed')}
        </div>
      )}

      {!client && (orDash(typedName) !== '—' || orDash(typedContact) !== '—') && (
        <div style={{ fontSize: '12px', color: theme.textSecondary, lineHeight: 1.5 }}>
          {typedName?.trim() && <div>{t('proj.clients.currentTyped', { name: typedName })}</div>}
          {typedContact?.trim() && (
            <div>{t('proj.clients.currentTypedContact', { name: typedContact })}</div>
          )}
          <div>{t('proj.clients.pickToLink')}</div>
        </div>
      )}

      {client && (
        <>
          <div
            data-testid="client-autofill"
            style={{
              background: theme.accentBg,
              border: `1px solid ${theme.accentBorder}`,
              borderRadius: '10px',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ fontSize: '12px', fontWeight: 600, color: theme.textSecondary }}>
              {t('proj.clients.filledFromClient')}
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '12px 24px',
              }}
            >
              {detail(t('proj.clients.legalName'), client.legalName)}
              {detail(t('proj.clients.taxId'), client.taxId)}
              {detail(
                t('proj.clients.address'),
                [client.address, client.city].filter(Boolean).join(', '),
              )}
              {detail(t('proj.clients.phoneEmail'), phoneAndEmail(client))}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 280px' }}>
              <SearchableSelect
                field
                label={t('proj.clients.contact')}
                value={value.contactId}
                placeholder={t('proj.clients.contactPlaceholder')}
                onChange={(v) => {
                  onChange({ clientId: value.clientId, contactId: v })
                }}
                options={[
                  { value: '', label: t('proj.clients.pickerNone') },
                  ...contacts.map((k) => ({
                    value: k.id,
                    label: k.role ? `${k.name} (${k.role})` : k.name,
                  })),
                ]}
              />
            </div>
            {canCreate && (
              <ActionButton
                variant="outline"
                onClick={() => {
                  setContactModal(true)
                }}
              >
                {t('proj.clients.newContactFor', { client: client.name })}
              </ActionButton>
            )}
          </div>
          {contact && (
            <div
              data-testid="contact-details"
              style={{ fontSize: '13px', color: theme.textPrimary }}
            >
              {t('proj.clients.contactDetails')}: <strong>{orDash(contact.email)}</strong> ·{' '}
              <strong>{orDash(contact.phone)}</strong>
            </div>
          )}
          <div style={{ fontSize: '12px', color: theme.textSecondary, lineHeight: 1.5 }}>
            {t('proj.clients.savedAsCopy')}
          </div>
        </>
      )}

      <ClientQuickCreateModal
        open={clientModal}
        onClose={() => {
          setClientModal(false)
        }}
        clients={clients}
        onCreated={(created) => {
          setClientModal(false)
          void select(created.id)
        }}
        onUseExisting={(existing) => {
          setClientModal(false)
          onChange({ clientId: existing.id, contactId: '' })
        }}
      />
      <ContactQuickCreateModal
        open={contactModal}
        onClose={() => {
          setContactModal(false)
        }}
        client={client}
        onCreated={(created) => {
          setContactModal(false)
          void select(created.clientId, created.id)
        }}
      />
    </div>
  )
}
