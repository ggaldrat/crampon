/**
 * Version comparée aux « min_app_version » des règles de modèles. Ces seuils
 * datent de PocketPal (1.17.3…), dont Crampon reprend le moteur en 1.22.0 :
 * c'est cette base qui compte, pas le numéro affiché de Crampon (0.12…,
 * crampon-commun/src/version.ts), sinon des modèles seraient écartés.
 */
export const RULES_APP_VERSION = '1.22.0';
