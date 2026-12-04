var assert = require('assert');
var crypto = require('crypto')
var jwt = require('jsonwebtoken')
var verifyToken = require('../verifyToken')
var ResponseError = require('../ResponseError')

// Throwaway test-only keys, generated per run
function generateKeys() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
}

let primary, second

describe('Token verification with two keys', function() {

  this.timeout(30000)

  before(function() {
    primary = generateKeys()
    second = generateKeys()
  })

  const sign = (keys, claims, options) => jwt.sign(claims || { partnerid: 'p1' }, keys.privateKey, Object.assign({ algorithm: 'RS256', expiresIn: 60 }, options))

  describe('verifyToken', function() {

    it('accepts a token signed by the primary key', function() {
      assert.equal(verifyToken(sign(primary), primary.publicKey).partnerid, 'p1')
      assert.equal(verifyToken(sign(primary), primary.publicKey, second.publicKey).partnerid, 'p1')
    })

    it('accepts a token signed by the second key when it is configured', function() {
      assert.equal(verifyToken(sign(second), primary.publicKey, second.publicKey).partnerid, 'p1')
    })

    it('rejects a token signed by the second key when it is not configured', function() {
      for (const key2 of [undefined, null, '']) {
        assert.throws(() => verifyToken(sign(second), primary.publicKey, key2), (err) => err instanceof jwt.JsonWebTokenError && err.message === 'invalid signature')
      }
    })

    it('rejects a token signed by an unknown key', function() {
      const other = generateKeys()
      assert.throws(() => verifyToken(sign(other), primary.publicKey, second.publicKey), /invalid signature/)
    })

    it('does not retry an expired token', function() {
      const token = sign(primary, null, { expiresIn: -60 })
      // a broken second key makes any retry fail with a different error
      assert.throws(() => verifyToken(token, primary.publicKey, 'not a key'), (err) => err instanceof jwt.TokenExpiredError)
    })

    it('rejects an expired token signed by the second key as expired', function() {
      const token = sign(second, null, { expiresIn: -60 })
      assert.throws(() => verifyToken(token, primary.publicKey, second.publicKey), (err) => err instanceof jwt.TokenExpiredError)
    })

    it('does not retry a token that is not active yet', function() {
      const token = sign(primary, null, { notBefore: 3600 })
      assert.throws(() => verifyToken(token, primary.publicKey, 'not a key'), (err) => err instanceof jwt.NotBeforeError)
    })

    it('does not retry a malformed token', function() {
      assert.throws(() => verifyToken('not.a.token', primary.publicKey, 'not a key'), /jwt malformed|invalid token/)
    })

    it('rejects an HS256 token', function() {
      const token = jwt.sign({ partnerid: 'p1' }, 'shared secret', { algorithm: 'HS256' })
      assert.throws(() => verifyToken(token, primary.publicKey, 'not a key'), /invalid algorithm/)
    })

    it('rejects an RS512 token signed by a trusted key', function() {
      assert.throws(() => verifyToken(sign(primary, null, { algorithm: 'RS512' }), primary.publicKey, 'not a key'), /invalid algorithm/)
      assert.throws(() => verifyToken(sign(second, null, { algorithm: 'RS512' }), primary.publicKey, second.publicKey), /invalid algorithm/)
    })
  })

  describe('api.authorize', function() {

    const createApi = (token, public_key2) => new (require('../api'))(null, null, { token, public_key: primary.publicKey, public_key2 })

    it('accepts a token signed by the second key', function() {
      const api = createApi(sign(second), second.publicKey)
      api.authorize()
      assert.equal(api.claims.partnerid, 'p1')
    })

    it('returns 401 with the primary error for an expired token', function() {
      const token = sign(primary, null, { expiresIn: -60 })
      assert.throws(() => createApi(token, 'not a key').authorize(), (err) => err instanceof ResponseError && err.response.statusCode === 401 && err.message === 'jwt expired')
    })

    it('returns 401 for a token signed by the second key when it is not configured', function() {
      assert.throws(() => createApi(sign(second), '').authorize(), (err) => err instanceof ResponseError && err.response.statusCode === 401 && err.message === 'invalid signature')
    })
  })

  describe('authentication refresh', function() {

    const user = { id: 'u1', attributes: { username: 'tester' } }
    const stubApi = { query: async () => [user], patch: async () => ({}) }
    const createAuth = (public_key2) => new (require('../authentication'))(stubApi, primary.privateKey, { public_key: primary.publicKey, public_key2, expires: 60, values: {} })
    const refreshQuery = (token) => 'grant_type=refresh_token&refresh_token=' + token

    it('accepts a refresh token signed by the second key', async function() {
      const response = await createAuth(second.publicKey).login(refreshQuery(sign(second, { username: 'tester', type: 'refresh' })))
      assert.equal(response.statusCode, 200)
      assert.ok(JSON.parse(response.body).access_token)
    })

    it('rejects a refresh token signed by the second key when it is not configured', async function() {
      await assert.rejects(() => createAuth(undefined).login(refreshQuery(sign(second, { username: 'tester', type: 'refresh' }))), /invalid signature/)
    })
  })

});
