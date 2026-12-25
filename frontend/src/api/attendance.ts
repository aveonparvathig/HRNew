import apiClient from './client';

export const attendanceAPI = {
  getMeta: () => apiClient.get('/attendance/meta'),
  saveShift: (data: any) => apiClient.post('/attendance/shifts', data),
  deleteShift: (shiftId: string) => apiClient.delete(`/attendance/shifts/${shiftId}`),
  getRoster: (month?: string) => apiClient.get('/attendance/roster', { params: month ? { month } : {} }),
  assign: (data: { personIds: string[]; startDate: string; endDate: string; shiftId: string }) =>
    apiClient.post('/attendance/roster/assign', data),
  clear: (personId: string, date: string) => apiClient.post('/attendance/roster/clear', { personId, date }),
  setProfile: (data: { personId: string; defaultShiftId?: string | null; weekOffDays?: number[]; weekOffRules?: { day: number; weeks: number[] }[] }) =>
    apiClient.post('/attendance/profile', data),

  getToday: (params: { date?: string } = {}) => apiClient.get('/attendance/today', { params }),
  getMine: () => apiClient.get('/attendance/me'),
  punch: (data: { direction: 'IN' | 'OUT'; latitude: number; longitude: number; accuracy: number; photo: string }) =>
    apiClient.post('/attendance/punch', data),
  getProof: (swipeId: string) => apiClient.get(`/attendance/swipes/${swipeId}/proof`),

  getSwipes: (personId: string, month?: string) => apiClient.get('/attendance/swipes', { params: { personId, ...(month ? { month } : {}) } }),
  addSwipe: (data: any) => apiClient.post('/attendance/swipes', data),
  deleteSwipe: (swipeId: string) => apiClient.delete(`/attendance/swipes/${swipeId}`),
  importSwipes: (text: string, useKeys: boolean) => apiClient.post('/attendance/swipes/import', { text, useKeys }),
  importSwipeSheet: (file: string, useKeys: boolean, commit: boolean) =>
    apiClient.post('/attendance/swipes/import-sheet', { file, useKeys, commit }),
  getExceptions: (month?: string) => apiClient.get('/attendance/exceptions', { params: month ? { month } : {} }),

  getDevices: () => apiClient.get('/attendance/devices'),
  saveDevice: (data: any) => data.id ? apiClient.put(`/attendance/devices/${data.id}`, data) : apiClient.post('/attendance/devices', data),
  renewDeviceKey: (id: string) => apiClient.post(`/attendance/devices/${id}/new-key`, {}),
  retryHeld: () => apiClient.post('/attendance/held-punches/retry', {}),
  assignHeld: (userId: string, personId: string) => apiClient.post('/attendance/held-punches/assign', { userId, personId }),
  getDeviceTrace: (id: string) => apiClient.get(`/attendance/devices/${id}/trace`),
  setDeviceTrace: (id: string, on: boolean) => apiClient.post(`/attendance/devices/${id}/trace`, { on }),
  getDeviceUsers: () => apiClient.get('/attendance/device-users'),
  sendDeviceUsers: (personIds: string[], deviceIds: string[]) => apiClient.post('/attendance/device-users/send', { personIds, deviceIds }),
  removeDeviceUsers: (pins: string[], deviceIds: string[]) => apiClient.post('/attendance/device-users/remove', { pins, deviceIds }),
  refreshDeviceUsers: (deviceIds: string[]) => apiClient.post('/attendance/device-users/refresh', { deviceIds }),
  linkDeviceUser: (pin: string, personId: string) => apiClient.post('/attendance/device-users/link', { pin, personId }),
  retryDeviceCommands: (ids: string[]) => apiClient.post('/attendance/device-commands/retry', { ids }),
  cancelDeviceCommands: (ids: string[]) => apiClient.post('/attendance/device-commands/cancel', { ids }),
  dismissHeld: (h: { deviceId: string; userId: string; reason: string }) =>
    apiClient.post('/attendance/held-punches/dismiss', { deviceId: h.deviceId, userId: h.userId, reason: h.reason }),

  getMuster: (month?: string) => apiClient.get('/attendance/muster', { params: month ? { month } : {} }),
  process: (month: string) => apiClient.post('/attendance/process', { month }),
  override: (data: { personId: string; date: string; status: string; note?: string }) => apiClient.post('/attendance/override', data),
  finalise: (month: string) => apiClient.post('/attendance/finalise', { month }),
  reopen: (month: string) => apiClient.post('/attendance/reopen', { month }),
};
