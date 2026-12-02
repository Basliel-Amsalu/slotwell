"""Verify synthetic, isolated demo workspaces without printing capability tokens."""
import concurrent.futures
import datetime
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request
import uuid

base = sys.argv[1].rstrip('/')


class Client:
    def __init__(self):
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def send(self, path, body=None):
        request = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(),
                                         headers={'User-Agent': 'SlotwellVerification/1.0', **({} if body is None else {'Content-Type': 'application/json'})},
                                         method='GET' if body is None else 'POST')
        try:
            response = self.opener.open(request, timeout=30)
        except urllib.error.HTTPError as error:
            response = error
        return response.status, json.load(response)


owner, other, guest = Client(), Client(), Client()
assert owner.send('/api/health')[0] == 200
status, state = owner.send('/api/bootstrap')
assert status == 200 and state['role'] == 'owner'
other_state = other.send('/api/bootstrap')[1]
now = state['serverNow'] / 60000
tomorrow = int((now + 180) // 1440) + 1
start = tomorrow * 1440 - 180 + 14 * 60
payload = {'resourceId': state['resources'][0]['id'], 'title': 'Synthetic deployment check',
           'start': start, 'end': start + 60, 'requestKey': str(uuid.uuid4())}
alternate = {**payload, 'requestKey': str(uuid.uuid4())}
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    futures = [pool.submit(owner.send, '/api/bookings', data) for data in [payload, alternate]]
    responses = [future.result() for future in futures]
assert sorted(code for code, _ in responses) == [201, 409], 'Concurrent overlap did not have one winner'
winner = next(i for i, r in enumerate(responses) if r[0] == 201)
winning_payload = [payload, alternate][winner]
booking = responses[winner][1]['booking']
replay_status, replay = owner.send('/api/bookings', winning_payload)
assert replay_status == 200 and replay['replayed'] and replay['booking']['id'] == booking['id']
assert other.send(f"/api/bookings/{booking['id']}/cancel", {'version': 1})[0] == 404
assert other.send('/api/bookings', {**payload, 'requestKey': str(uuid.uuid4())})[0] == 404
print('Passed: hosted concurrent overlap, idempotent retry and workspace isolation.')

status, invite = owner.send('/api/invites', {})
assert status == 201
status, joined = guest.send('/api/join', {'token': invite['token']})
assert status == 200 and joined['role'] == 'viewer'
assert any(b['id'] == booking['id'] for b in joined['bookings'])
assert guest.send('/api/bookings', {**payload, 'requestKey': str(uuid.uuid4())})[0] == 403
assert guest.send(f"/api/bookings/{booking['id']}/cancel", {'version': 1})[0] == 403
assert owner.send('/api/join', {'token': invite['token']})[0] == 409
assert owner.send(f"/api/bookings/{booking['id']}/cancel", {'version': 2})[0] == 409
assert owner.send(f"/api/bookings/{booking['id']}/cancel", {'version': 1})[0] == 200
status, replacement = owner.send('/api/bookings', {**payload, 'requestKey': str(uuid.uuid4())})
assert status == 201
assert owner.send(f"/api/bookings/{replacement['booking']['id']}/cancel", {'version': 1})[0] == 200
assert owner.send(f"/api/invites/{invite['id']}/revoke", {})[0] == 200
assert guest.send('/api/state')[0] == 401
assert Client().send('/api/join', {'token': invite['token']})[0] == 404
assert owner.send('/api/state')[0] == 200
assert not any(b['id'] == booking['id'] for b in other_state['bookings'])
print('Passed: read-only guest scope, owner preservation, version-safe cancellation, released slots and revocation.')
print('Synthetic check reservations were canceled and the guest link revoked. Demo history expires with its workspace.')
