const PR_FIELDS = `
  number
  title
  url
  isDraft
  author { login }
  updatedAt
  mergeable
  mergeStateStatus
  reviews(last: 100) {
    nodes { id state submittedAt body bodyText lastEditedAt author { login } }
  }
  comments(last: 100) { nodes { createdAt body author { login } } }
  reviewThreads(last: 100) {
    nodes {
      isResolved
      opener: comments(first: 1) { nodes { createdAt publishedAt author { login } } }
      comments(last: 10) { nodes { createdAt publishedAt body author { login } } }
    }
  }
  timelineItems(last: 30, itemTypes: [REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT]) {
    nodes {
      __typename
      ... on ReviewRequestedEvent {
        createdAt
        actor { login }
        requestedReviewer { ... on User { login } }
      }
      ... on ReviewRequestRemovedEvent {
        createdAt
        actor { login }
        requestedReviewer { ... on User { login } }
      }
    }
  }
  commits(last: 50) {
    nodes {
      commit {
        oid
        committedDate
        messageHeadline
        parents { totalCount }
        author { user { login } email }
      }
    }
  }
  headRefOid
  baseRefName
  statusCheckRollup: commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          contexts(first: 100) {
            nodes {
              ... on CheckRun { name status conclusion }
              ... on StatusContext { context state }
            }
          }
        }
      }
    }
  }
`;

export const PR_QUERY = `
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { ${PR_FIELDS} }
  }
}`;

export const LIST_QUERY = `
query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;
