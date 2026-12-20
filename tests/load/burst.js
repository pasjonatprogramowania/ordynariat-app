// Skok ruchu po powiadomieniu push: news, plan dnia i wydarzenia (ADR-0111, #558).
import http from 'k6/http'
import { check, sleep } from 'k6'
import { SLA_THRESHOLDS, publicEndpoints, recordStatus } from './common.js'

const vus = Number(__ENV.VUS || 150)
const ENDPOINTS_UNDER_BURST = ['news', 'plan_days', 'events']

export const options = {
  scenarios: {
    burst: {
      executor: 'ramping-vus',
      startVUs: 10,
      stages: [
        { duration: '10s', target: vus },
        { duration: __ENV.DURATION || '2m', target: vus },
        { duration: '20s', target: 0 },
      ],
    },
  },
  thresholds: SLA_THRESHOLDS,
}

export default function () {
  const endpoints = publicEndpoints(__ENV.PILGRIMAGE_ID).filter((endpoint) =>
    ENDPOINTS_UNDER_BURST.includes(endpoint.name),
  )
  for (const endpoint of endpoints) {
    const res = http.get(endpoint.url)
    recordStatus(res)
    check(res, { [`${endpoint.name}: status < 500`]: (r) => r.status < 500 })
  }
  sleep(1)
}
