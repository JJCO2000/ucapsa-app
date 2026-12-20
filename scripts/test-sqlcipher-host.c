/* Optional host validation of the exact OP-SQLite bundled SQLCipher source.
 * Only a temporary directory and synthetic data are used. No Android build.
 * Compile with the SQLCipher amalgamation and OpenSSL (see audit).
 */
#define _POSIX_C_SOURCE 200809L
#include <sqlite3.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <assert.h>

static const char key[] = "0123456789ababcd456789abcdef012389abcdef01234567cdef0123456789ab";
static const char wrong[] = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
static const char receipt[] = "UCAPSA_SYNTHETIC_RECEIPT_ONLY";
static sqlite3 *open_key(const char *path, const char *secret, int flags) {
  sqlite3 *db = NULL;
  assert(sqlite3_open_v2(path, &db, flags, NULL) == SQLITE_OK);
  assert(sqlite3_key_v2(db, "main", secret, (int)strlen(secret)) == SQLITE_OK);
  return db;
}
static void exec_ok(sqlite3 *db, const char *sql) {
  assert(sqlite3_exec(db, sql, NULL, NULL, NULL) == SQLITE_OK);
}
static void check_receipt(sqlite3 *db) {
  sqlite3_stmt *stmt = NULL;
  assert(sqlite3_prepare_v2(db, "SELECT value FROM receipt", -1, &stmt, NULL) == SQLITE_OK);
  assert(sqlite3_step(stmt) == SQLITE_ROW);
  assert(strcmp((const char *)sqlite3_column_text(stmt, 0), receipt) == 0);
  assert(sqlite3_finalize(stmt) == SQLITE_OK);
}
int main(void) {
  char dir[] = "/tmp/ucapsa-sqlcipher-host-XXXXXX";
  assert(mkdtemp(dir) != NULL);
  char filename[256];
  assert(snprintf(filename, sizeof filename, "%s/probe.sqlite", dir) > 0);
  assert(strlen(key) == 64 && strlen(wrong) == 64);
  sqlite3 *db = open_key(filename, key, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
  sqlite3_stmt *version = NULL;
  assert(sqlite3_prepare_v2(db, "PRAGMA cipher_version", -1, &version, NULL) == SQLITE_OK);
  assert(sqlite3_step(version) == SQLITE_ROW);
  const char *cipher_version = (const char *)sqlite3_column_text(version, 0);
  assert(cipher_version != NULL && strlen(cipher_version) > 0);
  printf("SQLCipher host version: %s\n", cipher_version);
  assert(sqlite3_finalize(version) == SQLITE_OK);
  exec_ok(db, "CREATE TABLE receipt(value TEXT NOT NULL)");
  sqlite3_stmt *insert = NULL;
  assert(sqlite3_prepare_v2(db, "INSERT INTO receipt VALUES (?)", -1, &insert, NULL) == SQLITE_OK);
  assert(sqlite3_bind_text(insert, 1, receipt, -1, SQLITE_STATIC) == SQLITE_OK);
  assert(sqlite3_step(insert) == SQLITE_DONE);
  assert(sqlite3_finalize(insert) == SQLITE_OK);
  check_receipt(db);
  assert(sqlite3_close(db) == SQLITE_OK);
  FILE *file = fopen(filename, "rb");
  assert(file != NULL);
  unsigned char header[16];
  assert(fread(header, 1, sizeof header, file) == sizeof header);
  assert(memcmp(header, "SQLite format 3", 15) != 0);
  assert(fclose(file) == 0);
  db = open_key(filename, wrong, SQLITE_OPEN_READONLY);
  int rc = sqlite3_exec(db, "SELECT name FROM sqlite_master LIMIT 1", NULL, NULL, NULL);
  assert((rc & 0xff) == SQLITE_NOTADB);
  assert(strstr(sqlite3_errmsg(db), "not a database") != NULL);
  assert(sqlite3_close(db) == SQLITE_OK);
  db = open_key(filename, key, SQLITE_OPEN_READONLY);
  check_receipt(db);
  assert(sqlite3_close(db) == SQLITE_OK);
  assert(unlink(filename) == 0);
  assert(rmdir(dir) == 0);
  puts("PASS: real host SQLCipher, encrypted header, wrong key SQLITE_NOTADB, correct-key durable reopen");
}
