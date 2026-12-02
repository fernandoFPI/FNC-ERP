import { gql } from '@apollo/client'

// Assign to department (migration 339, playbook #143): the people a requisition or an expense claim can be handed to. The
// gateway's employees query is company scoped and open to any signed-in user (the receiver pickers already use it); only
// what the picker shows is asked for. An employee with no login cannot review anything, so the picker drops them and the
// server refuses them too.
export const DEPARTMENT_REVIEW_EMPLOYEES_QUERY = gql`
  query DepartmentReviewEmployees {
    employees(is_active: true) {
      id
      first_name
      last_name
      job_title
      department_name
      user_id
    }
  }
`
