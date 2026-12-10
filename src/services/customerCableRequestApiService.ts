import { httpClient } from '../api/httpClient';
import type {
  CustomerCableMessageDto,
  CustomerCableRequestDto,
  StaffCustomerMessageDto,
} from '../domain/customerCableRequestView';

export type { CustomerCableMessageDto, CustomerCableRequestDto, StaffCustomerMessageDto };

const CUSTOMER_BASE = '/api/customer/cable-requests';
const STAFF_BASE = '/api/custom-cable-requests';

export async function listCustomerCableRequestsApi(token: string | null): Promise<CustomerCableRequestDto[]> {
  const data = await httpClient.get<{ requests: CustomerCableRequestDto[] }>(CUSTOMER_BASE, { token });
  return data.requests;
}

/** Customer withdraws one cable while it is still with the Technical Office. */
export async function cancelCustomerCableRequestApi(token: string | null, requestId: string): Promise<void> {
  await httpClient.post(`${STAFF_BASE}/${encodeURIComponent(requestId)}/customer_cancel`, {}, { token });
}

export async function listCustomerCableMessagesApi(token: string | null, requestId: string): Promise<CustomerCableMessageDto[]> {
  const data = await httpClient.get<{ messages: CustomerCableMessageDto[] }>(`${CUSTOMER_BASE}/${encodeURIComponent(requestId)}/messages`, { token });
  return data.messages;
}

export async function sendCustomerCableMessageApi(token: string | null, requestId: string, body: string): Promise<CustomerCableMessageDto> {
  const data = await httpClient.post<{ message: CustomerCableMessageDto }>(`${CUSTOMER_BASE}/${encodeURIComponent(requestId)}/messages`, { body }, { token });
  return data.message;
}

/** Internal side: the department leader reads and answers the customer's messages on a request. */
export async function listStaffCustomerMessagesApi(token: string | null, requestId: string): Promise<StaffCustomerMessageDto[]> {
  const data = await httpClient.get<{ messages: StaffCustomerMessageDto[] }>(`${STAFF_BASE}/${encodeURIComponent(requestId)}/customer-messages`, { token });
  return data.messages;
}

export async function replyToCustomerApi(token: string | null, requestId: string, body: string): Promise<StaffCustomerMessageDto> {
  const data = await httpClient.post<{ message: StaffCustomerMessageDto }>(`${STAFF_BASE}/${encodeURIComponent(requestId)}/customer-messages`, { body }, { token });
  return data.message;
}
