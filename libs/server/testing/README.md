# testing

Test support for the server libraries (tagged `type:testing`, used only from specs).

- `startTestPostgres()` starts a throwaway `postgres:17-alpine` container through Testcontainers.
  Integration specs connect with `container.getConnectionUri()` and call `container.stop()` in a
  `finally` block, so a failing test never leaks a container.
- Before starting, it points Testcontainers at the active Docker context when `DOCKER_HOST` is
  unset and `/var/run/docker.sock` is missing, which is how Colima, OrbStack and Rancher Desktop
  are set up on macOS. Testcontainers does not read Docker contexts on its own. An explicit
  `DOCKER_HOST` always wins.

## Running unit tests

Run `nx test testing` to execute the unit tests via [Vitest](https://vitest.dev/).
