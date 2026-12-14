import { gql } from '@apollo/client'

// A person's own sidebar arrangement (playbook #183, migration 357): pinned pages, hidden pages and sections, section order, view.
// A preference, never an access rule: it only reorders and hides what the person's permissions already show.
const SIDEBAR_PREFERENCES_FIELDS = gql`
  fragment SidebarPreferencesFields on SidebarPreferences {
    pinned
    hidden
    sectionOrder
    view
  }
`

export const MY_SIDEBAR_PREFERENCES_QUERY = gql`
  ${SIDEBAR_PREFERENCES_FIELDS}
  query MySidebarPreferences {
    mySidebarPreferences {
      ...SidebarPreferencesFields
    }
  }
`

export const SET_MY_SIDEBAR_PREFERENCES = gql`
  ${SIDEBAR_PREFERENCES_FIELDS}
  mutation SetMySidebarPreferences($input: SidebarPreferencesInput!) {
    setMySidebarPreferences(input: $input) {
      ...SidebarPreferencesFields
    }
  }
`

export const RESET_MY_SIDEBAR_PREFERENCES = gql`
  ${SIDEBAR_PREFERENCES_FIELDS}
  mutation ResetMySidebarPreferences {
    resetMySidebarPreferences {
      ...SidebarPreferencesFields
    }
  }
`
