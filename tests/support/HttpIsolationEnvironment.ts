import NodeEnvironment from 'jest-environment-node';
import { snapshotHttp } from './snapshotHttp';

/**
 * Node environment that undoes nock's `http`/`https` patch when a test file ends.
 *
 * The `afterAll(() => nock.restore())` of a file does not run when all of its tests are filtered
 * out (`jest -t`), so the next file of the worker inherited the patch and its cookie jar stored
 * nothing. The environment teardown runs for every file.
 */
export default class HttpIsolationEnvironment extends NodeEnvironment {
  private readonly restoreHttp = snapshotHttp();

  override async teardown(): Promise<void> {
    this.restoreHttp();
    await super.teardown();
  }
}
