import api from './api';

export async function listIntegrations(params = {}) {
  const { data } = await api.get('/admin/integrations', { params });
  return data.data;
}

export async function getIntegration(id) {
  const { data } = await api.get(`/admin/integrations/${id}`);
  return data.data;
}

export async function getIntegrationProviders() {
  const { data } = await api.get('/admin/integrations/providers');
  return data.data;
}

export async function createIntegration(payload) {
  const { data } = await api.post('/admin/integrations', payload);
  return data.data;
}

export async function updateIntegration(id, payload) {
  const { data } = await api.put(`/admin/integrations/${id}`, payload);
  return data.data;
}

export async function deleteIntegration(id) {
  await api.delete(`/admin/integrations/${id}`);
}

export async function getIntegrationBalance(id) {
  const { data } = await api.get(`/admin/integrations/${id}/balance`);
  return data.data;
}

export async function testIntegration(id, payload = {}) {
  const { data } = await api.post(`/admin/integrations/${id}/test`, payload);
  return data.data;
}

export async function getIntegrationUsage(params = {}) {
  const { data } = await api.get('/admin/integrations/usage', { params });
  return data;
}

// AYK-527: the SMS provider account kept from the admin panel (super administrator only).
export async function getSmsAccount() { const { data } = await api.get('/admin/sms-account'); return data.data; }
export async function saveSmsAccount(payload) { const { data } = await api.put('/admin/sms-account', payload); return data.data; }
export async function removeSmsAccount() { const { data } = await api.delete('/admin/sms-account'); return data.data; }
export async function testSmsAccount(to) { const { data } = await api.post('/admin/sms-account/test', { to }, { quiet: true }); return data.data; }

// AYK-528: the link to the SMS provider: its state and the table of outages.
export async function getSmsHealth(days = 30) { const { data } = await api.get('/admin/integrations/sms-health', { params: { days } }); return data.data; }
export async function checkSmsHealth() { const { data } = await api.post('/admin/integrations/sms-health/check', null, { quiet: true }); return data.data; }

// AYK-530: messages from the administration to providers.
export async function findBroadcastProviders(q) { const { data } = await api.get('/admin/broadcasts/providers', { params: { q } }); return data.data; }
export async function previewBroadcast(payload) { const { data } = await api.post('/admin/broadcasts/preview', payload, { quiet: true }); return data.data; }
export async function sendBroadcast(payload) { const { data } = await api.post('/admin/broadcasts', payload); return data; }
export async function listBroadcasts() { const { data } = await api.get('/admin/broadcasts'); return data.data; }
export async function getBroadcast(id) { const { data } = await api.get(`/admin/broadcasts/${id}`); return data.data; }

// AYK-532: the domain-ownership token of the Saudi Business Center.
export async function getDomainVerification() { const { data } = await api.get('/admin/domain-verification'); return data.data; }
export async function saveDomainVerification(value) { const { data } = await api.put('/admin/domain-verification', { value }); return data; }

// AYK-540: the sender name alone, and a free test message (phone, text, sender) through whatever sends the site's SMS now.
export async function setSmsSender(sender) { const { data } = await api.put('/admin/sms-account/sender', { sender }); return data.data; }
export async function sendSmsTest(payload) { const { data } = await api.post('/admin/sms-account/test-send', payload, { quiet: true }); return data.data; }
