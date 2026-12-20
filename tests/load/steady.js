// Stały ruch mieszany pielgrzymów: plan, pieśni, modlitwy, mapa, aktualności,
// opcjonalnie pokoje czatu (ADR-0111, issue #558).
import http from 'k6/http'
import { check, sleep } from 'k6'
import { SLA_THRESHOLDS, baseUrl, publicEndpoints, recordStatus } from './common.js'

export const options = {
  scenarios: {
    steady: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 50),
      duration: __ENV.DURATION || '5m',
    },
  },
  thresholds: SLA_THRESHOLDS,
}

export default function () {
  const endpoints = publicEndpoints(__ENV.PILGRIMAGE_ID)
  if (__ENV.LOAD_USER_TOKEN) {
    endpoints.push({
      name: 'chat_rooms',
      url: `${baseUrl()}/api/collections/chat_rooms/records?perPage=20`,
      headers: { Authorization: __ENV.LOAD_USER_TOKEN },
    })
  }

  for (const endpoint of endpoints) {
    const res = http.get(endpoint.url, endpoint.headers ? { headers: endpoint.headers } : undefined)
    recordStatus(res)
    check(res, { [`${endpoint.name}: status < 500`]: (r) => r.status < 500 })
  }
  sleep(1)
}
