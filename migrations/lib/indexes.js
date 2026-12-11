// Shared by the migrations (migrate-mongo only runs the .js files directly
// in migrations/, not this folder).

// Lists a collection's indexes. On an empty database the collection does
// not exist yet and listIndexes fails with NamespaceNotFound (code 26);
// treat that as "no indexes", since createIndex creates the collection.
const listIndexes = async (collection) => {
  try {
    return await collection.indexes();
  } catch (error) {
    if (error.code === 26) return [];
    throw error;
  }
};

module.exports = { listIndexes };
