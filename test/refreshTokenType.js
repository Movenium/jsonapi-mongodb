var assert = require('assert')
var crypto = require('crypto')
var jwt = require('jsonwebtoken')
var Api = require('../api')
var Authentication = require('../authentication')
var ResponseError = require('../ResponseError')

// Throwaway key pair generated per run; never a real signing key.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})

const sign = (claims, expiresIn = 3600) => jwt.sign(claims, privateKey, { algorithm: 'RS256', expiresIn })

const baseClaims = { username: 'tester', partnerid: '123', userid: '456' }

function authorizeWith(token) {
  const api = new Api(null, null, { token, public_key: publicKey })
  api.authorize()
  return api
}

describe('Refresh token type check', function() {

  describe('api.authorize()', function() {
    it('accepts an access token', function() {
      const api = authorizeWith(sign(baseClaims))
      assert.strictEqual(api.claims.partnerid, '123')
    })

    it('rejects a refresh token marked with type: "refresh"', function() {
      assert.throws(
        () => authorizeWith(sign(Object.assign({ type: 'refresh' }, baseClaims))),
        (err) => err instanceof ResponseError && err.response.statusCode === 401
      )
    })

    it('rejects a refresh token marked with tokentype: "refresh"', function() {
      assert.throws(
        () => authorizeWith(sign(Object.assign({ tokentype: 'refresh' }, baseClaims))),
        (err) => err instanceof ResponseError && err.response.statusCode === 401
      )
    })

    it('accepts a token whose type is something other than refresh', function() {
      const api = authorizeWith(sign(Object.assign({ type: 'service' }, baseClaims)))
      assert.strictEqual(api.claims.type, 'service')
    })
  })

  describe('authentication.login() refresh grant', function() {
    const user = { id: 'u1', attributes: { username: 'tester', partnerid: '123' } }

    function makeAuth() {
      const calls = { query: 0 }
      const api = {
        query: async () => { calls.query++; return [user] },
        patch: async () => {}
      }
      const auth = new Authentication(api, privateKey, {
        public_key: publicKey,
        values: { username: 'attributes.username', partnerid: 'attributes.partnerid' },
        expires: 3600
      })
      return { auth, calls }
    }

    const refreshWith = (auth, token) =>
      auth.login(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token, client_id: 'testclient' }).toString())

    it('issues a new token pair for a refresh token', async function() {
      const { auth } = makeAuth()
      const response = await refreshWith(auth, sign(Object.assign({ type: 'refresh' }, baseClaims)))

      assert.strictEqual(response.statusCode, 200)
      const body = JSON.parse(response.body)
      assert.ok(body.access_token)
      assert.strictEqual(jwt.verify(body.refresh_token, publicKey).type, 'refresh')
      assert.strictEqual(jwt.verify(body.access_token, publicKey).type, undefined)
    })

    it('rejects an access token and does not look up the user', async function() {
      const { auth, calls } = makeAuth()
      const response = await refreshWith(auth, sign(baseClaims))

      assert.strictEqual(response.statusCode, 400)
      assert.strictEqual(JSON.parse(response.body).error, 'refresh failed')
      assert.strictEqual(calls.query, 0)
    })

    it('rejects a token whose type is something other than refresh', async function() {
      const { auth, calls } = makeAuth()
      const response = await refreshWith(auth, sign(Object.assign({ type: 'service' }, baseClaims)))

      assert.strictEqual(response.statusCode, 400)
      assert.strictEqual(calls.query, 0)
    })

    it('rejects a token whose type and tokentype claims disagree', async function() {
      const { auth, calls } = makeAuth()
      const response = await refreshWith(auth, sign(Object.assign({ type: 'refresh', tokentype: 'access' }, baseClaims)))

      assert.strictEqual(response.statusCode, 400)
      assert.strictEqual(calls.query, 0)
    })
  })
})
