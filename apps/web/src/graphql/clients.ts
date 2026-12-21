import { gql } from '@apollo/client'

// Clients: one shared list for the group (migration 358, playbook #189).

const CLIENT_FIELDS = gql`
  fragment ClientFields on Client {
    id
    name
    legalName
    taxId
    address
    city
    countryCode
    phone
    email
    notes
    isActive
    projectCount
    contactCount
    contacts {
      id
      clientId
      name
      role
      email
      phone
      isActive
    }
  }
`

export const CLIENTS_QUERY = gql`
  ${CLIENT_FIELDS}
  query Clients($includeInactive: Boolean, $search: String) {
    clients(includeInactive: $includeInactive, search: $search) {
      ...ClientFields
    }
  }
`

export const CLIENT_QUERY = gql`
  ${CLIENT_FIELDS}
  query Client($id: ID!) {
    client(id: $id) {
      ...ClientFields
    }
  }
`

export const CREATE_CLIENT = gql`
  ${CLIENT_FIELDS}
  mutation CreateClient($input: ClientInput!) {
    createClient(input: $input) {
      ...ClientFields
    }
  }
`

export const UPDATE_CLIENT = gql`
  ${CLIENT_FIELDS}
  mutation UpdateClient($id: ID!, $input: ClientInput!) {
    updateClient(id: $id, input: $input) {
      ...ClientFields
    }
  }
`

export const CREATE_CLIENT_CONTACT = gql`
  mutation CreateClientContact($clientId: ID!, $input: ClientContactInput!) {
    createClientContact(clientId: $clientId, input: $input) {
      id
      clientId
      name
      role
      email
      phone
      isActive
    }
  }
`

export const UPDATE_CLIENT_CONTACT = gql`
  mutation UpdateClientContact($id: ID!, $input: ClientContactInput!) {
    updateClientContact(id: $id, input: $input) {
      id
      clientId
      name
      role
      email
      phone
      isActive
    }
  }
`
