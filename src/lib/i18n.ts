import { listen } from '@tauri-apps/api/event';
import { appDataDir, join } from '@tauri-apps/api/path';
import { readDir, readTextFile } from '@tauri-apps/plugin-fs';
import { useCallback } from 'react';
import { create } from 'zustand';
import { localesService } from '@/services/locales-service';

const MINIMAL_FALLBACK_EN: Record<string, string> = {
  Version: 'Version',
  'Desktop App': 'Desktop App',
  'Check for Updates': 'Check for Updates',
  'Updating...': 'Updating...',
  'Update available': 'Update available',
  'Your app is up to date': 'Your app is up to date',
  'Starting Lumen…': 'Starting Lumen…',
  'Welcome to Lumen': 'Welcome to Lumen',
  'Choose the modules you want to install. You can manage them anytime in Settings → Modules.':
    'Choose the modules you want to install. You can manage them anytime in Settings → Modules.',
  Verified: 'Verified',
  Installed: 'Installed',
  Installing: 'Installing',
  '{{count}} selected': '{{count}} selected',
  'Select all': 'Select all',
  Clear: 'Clear',
  Refresh: 'Refresh',
  'Could not load the module catalog': 'Could not load the module catalog',
  'Try again': 'Try again',
  'No modules available': 'No modules available',
  'Skip for now': 'Skip for now',
  'Install selected': 'Install selected',
  'Last seen short': 'Last',
  // Media History
  'mediaHistory.title': 'Media History',
  'mediaHistory.allTypes': 'All types',
  'mediaHistory.mediaType': 'Type',
  'mediaHistory.dateRange': 'Date range',
  'mediaHistory.selectDateRange': 'Select date range',
  'mediaHistory.search': 'Search',
  'mediaHistory.searchPlaceholder': 'Search by title or artist',
  'mediaHistory.refresh': 'Refresh',
  'mediaHistory.clear': 'Clear',
  'mediaHistory.clearConfirm': 'Are you sure you want to clear all history?',
  'mediaHistory.empty': 'No history yet. Present some media to get started.',
  'mediaHistory.emptyTitle': 'No history yet',
  'mediaHistory.emptyDescription': 'Present some media to get started.',
  'mediaHistory.noResultsTitle': 'No matching entries',
  'mediaHistory.noResultsDescription': 'Try adjusting your search, media type or date range.',
  'mediaHistory.playedCount': 'Play count',
  'mediaHistory.lastPlayed': 'Last played',
  'mediaHistory.totalEntries': 'Total entries',
  'mediaHistory.replay': 'Replay',
  'mediaHistory.type.video': 'Video',
  'mediaHistory.type.audio': 'Audio',
  'mediaHistory.type.image': 'Image',
  'mediaHistory.type.lyrics': 'Lyrics',
  'mediaHistory.type.presentation': 'Presentation',
  'mediaHistory.type.text': 'Text',
  'mediaHistory.type.files': 'Files',
  'mediaHistory.preset.last7': 'Last 7 days',
  'mediaHistory.preset.last30': 'Last 30 days',
  'mediaHistory.preset.last90': 'Last 90 days',
  'mediaHistory.purgeNotice': 'Old entries older than {{days}} days are automatically removed.',
  'mediaHistory.remove': 'Remove',
  'mediaHistory.removeConfirm': 'Remove this entry from history?',
  'mediaHistory.clearHistory': 'Clear history',
  'mediaHistory.loading': 'Loading...',
  'mediaHistory.loadError': 'Could not load history',
  'mediaHistory.replayError': 'Could not replay this media',
  'mediaHistory.fileMissing': 'The file is no longer available.',
  'mediaHistory.replayUnsupported': 'Replay is not available for this media type.',
  'mediaHistory.actionError': 'Could not update history',
};

const MINIMAL_FALLBACK_PT_BR: Record<string, string> = {
  Version: 'Versão',
  'Desktop App': 'App Desktop',
  'Check for Updates': 'Verificar Atualizações',
  'Updating...': 'Atualizando...',
  'Update available': 'Atualização disponível',
  'Your app is up to date': 'Seu app está atualizado',
  'Starting Lumen…': 'Iniciando Lumen…',
  'Welcome to Lumen': 'Bem-vindo ao Lumen',
  'Choose the modules you want to install. You can manage them anytime in Settings → Modules.':
    'Escolha os módulos que deseja instalar. Você pode gerenciá-los a qualquer momento em Configurações → Módulos.',
  Verified: 'Verificado',
  Instalado: 'Instalado',
  Installing: 'Instalando',
  '{{count}} selected': '{{count}} selecionados',
  'Select all': 'Selecionar todos',
  Clear: 'Limpar',
  Refresh: 'Atualizar',
  'Could not load the module catalog': 'Não foi possível carregar o catálogo de módulos',
  'Try again': 'Tentar novamente',
  'No modules available': 'Nenhum módulo disponível',
  'Skip for now': 'Pular por enquanto',
  'Install selected': 'Instalar selecionados',
  'Last seen short': 'Visto',
  // Media History
  'mediaHistory.title': 'Histórico de mídia',
  'mediaHistory.allTypes': 'Todos os tipos',
  'mediaHistory.mediaType': 'Tipo',
  'mediaHistory.dateRange': 'Intervalo de datas',
  'mediaHistory.selectDateRange': 'Selecionar intervalo de datas',
  'mediaHistory.search': 'Pesquisar',
  'mediaHistory.searchPlaceholder': 'Pesquisar por título ou artista',
  'mediaHistory.refresh': 'Atualizar',
  'mediaHistory.clear': 'Limpar',
  'mediaHistory.clearConfirm': 'Tem certeza de que deseja limpar todo o histórico?',
  'mediaHistory.empty': 'Ainda não há histórico. Apresente uma mídia para começar.',
  'mediaHistory.emptyTitle': 'Nenhum histórico ainda',
  'mediaHistory.emptyDescription': 'Apresente alguma mídia para começar.',
  'mediaHistory.noResultsTitle': 'Nenhuma entrada encontrada',
  'mediaHistory.noResultsDescription':
    'Tente ajustar a pesquisa, o tipo de mídia ou o intervalo de datas.',
  'mediaHistory.playedCount': 'Reproduções',
  'mediaHistory.lastPlayed': 'Última reprodução',
  'mediaHistory.totalEntries': 'Total de entradas',
  'mediaHistory.replay': 'Reproduzir',
  'mediaHistory.type.video': 'Vídeo',
  'mediaHistory.type.audio': 'Áudio',
  'mediaHistory.type.image': 'Imagem',
  'mediaHistory.type.lyrics': 'Letra',
  'mediaHistory.type.presentation': 'Apresentação',
  'mediaHistory.type.text': 'Texto',
  'mediaHistory.type.files': 'Arquivos',
  'mediaHistory.preset.last7': 'Últimos 7 dias',
  'mediaHistory.preset.last30': 'Últimos 30 dias',
  'mediaHistory.preset.last90': 'Últimos 90 dias',
  'mediaHistory.purgeNotice': 'Entradas com mais de {{days}} dias são removidas automaticamente.',
  'mediaHistory.remove': 'Remover',
  'mediaHistory.removeConfirm': 'Remover esta entrada do histórico?',
  'mediaHistory.clearHistory': 'Limpar histórico',
  'mediaHistory.loading': 'Carregando...',
  'mediaHistory.loadError': 'Não foi possível carregar o histórico',
  'mediaHistory.replayError': 'Não foi possível reproduzir esta mídia',
  'mediaHistory.fileMissing': 'O arquivo não está mais disponível.',
  'mediaHistory.replayUnsupported': 'A reprodução não está disponível para este tipo de mídia.',
  'mediaHistory.actionError': 'Não foi possível atualizar o histórico',
};

const MINIMAL_FALLBACK_PT_PT: Record<string, string> = {
  Version: 'Versão',
  'Desktop App': 'Aplicação de Área de Trabalho',
  'Check for Updates': 'Verificar Atualizações',
  'Updating...': 'A actualizar...',
  'Update available': 'Atualização disponível',
  'Your app is up to date': 'A sua aplicação está atualizada',
  'Starting Lumen…': 'A iniciar Lumen…',
  'Welcome to Lumen': 'Bem-vindo ao Lumen',
  'Choose the modules you want to install. You can manage them anytime in Settings → Modules.':
    'Escolha os módulos que deseja instalar. Pode gerir-os a qualquer momento em Definições → Módulos.',
  Verified: 'Verificado',
  Instalado: 'Instalado',
  Installing: 'A instalar',
  '{{count}} selected': '{{count}} seleccionados',
  'Select all': 'Seleccionar tudo',
  Clear: 'Limpar',
  Refresh: 'Atualizar',
  'Could not load the module catalog': 'Não foi possível carregar o catálogo de módulos',
  'Try again': 'Tentar novamente',
  'No modules available': 'Nenhum módulo disponível',
  'Skip for now': 'Pular por enquanto',
  'Install selected': 'Instalar seleccionados',
  'Last seen short': 'Visto',
  // Media History
  'mediaHistory.title': 'Histórico de mídia',
  'mediaHistory.allTypes': 'Todos os tipos',
  'mediaHistory.mediaType': 'Tipo',
  'mediaHistory.dateRange': 'Intervalo de datas',
  'mediaHistory.selectDateRange': 'Seleccionar intervalo de datas',
  'mediaHistory.search': 'Pesquisar',
  'mediaHistory.searchPlaceholder': 'Pesquisar por título ou artista',
  'mediaHistory.refresh': 'Atualizar',
  'mediaHistory.clear': 'Limpar',
  'mediaHistory.clearConfirm': 'Tem a certeza de que pretende limpar todo o histórico?',
  'mediaHistory.empty': 'Ainda não há histórico. Apresente multimédia para começar.',
  'mediaHistory.emptyTitle': 'Ainda não há histórico',
  'mediaHistory.emptyDescription': 'Apresente multimédia para começar.',
  'mediaHistory.noResultsTitle': 'Nenhuma entrada encontrada',
  'mediaHistory.noResultsDescription':
    'Experimente ajustar a pesquisa, o tipo de multimédia ou o intervalo de datas.',
  'mediaHistory.playedCount': 'Reproduções',
  'mediaHistory.lastPlayed': 'Última reprodução',
  'mediaHistory.totalEntries': 'Total de entradas',
  'mediaHistory.replay': 'Reproduzir',
  'mediaHistory.type.video': 'Vídeo',
  'mediaHistory.type.audio': 'Áudio',
  'mediaHistory.type.image': 'Imagem',
  'mediaHistory.type.lyrics': 'Letra',
  'mediaHistory.type.presentation': 'Apresentação',
  'mediaHistory.type.text': 'Texto',
  'mediaHistory.type.files': 'Ficheiros',
  'mediaHistory.preset.last7': 'Últimos 7 dias',
  'mediaHistory.preset.last30': 'Últimos 30 dias',
  'mediaHistory.preset.last90': 'Últimos 90 dias',
  'mediaHistory.purgeNotice': 'Entradas com mais de {{days}} dias são removidas automaticamente.',
  'mediaHistory.remove': 'Remover',
  'mediaHistory.removeConfirm': 'Remover esta entrada do histórico?',
  'mediaHistory.clearHistory': 'Limpar histórico',
  'mediaHistory.loading': 'A carregar...',
  'mediaHistory.loadError': 'Não foi possível carregar o histórico',
  'mediaHistory.replayError': 'Não foi possível reproduzir este conteúdo',
  'mediaHistory.fileMissing': 'O ficheiro já não está disponível.',
  'mediaHistory.replayUnsupported': 'A reprodução não está disponível para este tipo de ficheiro.',
  'mediaHistory.actionError': 'Não foi possível atualizar o histórico',
};

const BUNDLED_FALLBACK: Record<string, Record<string, string>> = {
  en: MINIMAL_FALLBACK_EN,
  'pt-BR': MINIMAL_FALLBACK_PT_BR,
  'pt-PT': MINIMAL_FALLBACK_PT_PT,
};

const BUNDLED_LANGUAGES: LanguageMeta[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'en-GB', name: 'English (UK)', nativeName: 'English (UK)' },
  { code: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)' },
  { code: 'pt-PT', name: 'Portuguese (Portugal)', nativeName: 'Português (Portugal)' },
  { code: 'es-AR', name: 'Spanish (Argentina)', nativeName: 'Español (Argentina)' },
  { code: 'es-ES', name: 'Spanish (Spain)', nativeName: 'Español (España)' },
];

const LOCALES_CACHE_KEY = 'lumen-locales-cache';

interface LocalesCache {
  runtime: Record<string, Record<string, string>>;
  languages: LanguageMeta[];
}

function readLocalesCache(): LocalesCache | null {
  try {
    const raw = localStorage.getItem(LOCALES_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LocalesCache;
  } catch {
    return null;
  }
}

function writeLocalesCache(cache: LocalesCache): void {
  try {
    localStorage.setItem(LOCALES_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* storage full or unavailable */
  }
}

export interface LanguageMeta {
  code: string;
  name: string;
  nativeName: string;
}

interface I18nState {
  locale: string;
  runtime: Record<string, Record<string, string>>;
  languages: LanguageMeta[];
  setLocale: (locale: string) => void;
}

export const useI18nStore = create<I18nState>((set) => ({
  locale: localStorage.getItem('lumen-language') ?? 'en',
  runtime: {},
  languages: [],
  setLocale: (locale) => {
    localStorage.setItem('lumen-language', locale);
    document.documentElement.lang = locale;
    set({ locale });
  },
}));

function interpolate(str: string, params: Record<string, string | number>): string {
  return str.replace(/\{\{(\w+)\}\}/g, (_, k) => String(params[k] ?? ''));
}

function resolve(locale: string, key: string, params?: Record<string, string | number>): string {
  const { runtime } = useI18nStore.getState();
  const runtimeDict = runtime[locale] ?? {};
  const runtimeEn = runtime.en ?? {};
  const raw =
    runtimeDict[key] ??
    runtimeEn[key] ??
    BUNDLED_FALLBACK[locale]?.[key] ??
    BUNDLED_FALLBACK.en[key] ??
    key;
  return params ? interpolate(raw, params) : raw;
}

async function loadLocalesFromDisk(): Promise<void> {
  try {
    const dir = await appDataDir();
    const localesDir = await join(dir, 'locales');
    const entries = await readDir(localesDir);
    const runtime: Record<string, Record<string, string>> = {};
    let languages: LanguageMeta[] = [];

    const indexRaw = await readTextFile(await join(localesDir, 'languages.json')).catch(() => '');
    if (indexRaw) {
      languages = JSON.parse(indexRaw) as LanguageMeta[];
    }

    for (const entry of entries) {
      if (!entry.isFile || entry.name === 'languages.json') continue;
      if (!entry.name.endsWith('.json')) continue;
      const code = entry.name.replace(/\.json$/, '');
      const raw = await readTextFile(await join(localesDir, entry.name));
      try {
        runtime[code] = JSON.parse(raw) as Record<string, string>;
      } catch {
        /* skip corrupt file */
      }
    }

    if (Object.keys(runtime).length > 0) {
      useI18nStore.setState({ runtime, languages });
      writeLocalesCache({ runtime, languages });
    } else if (languages.length > 0) {
      useI18nStore.setState({ languages });
      writeLocalesCache({ runtime, languages });
    }
  } catch {
    /* not synced yet */
  }
  const cached = readLocalesCache();
  if (cached && Object.keys(cached.runtime).length > 0) {
    useI18nStore.setState({ runtime: cached.runtime, languages: cached.languages });
  } else if (cached && cached.languages.length > 0) {
    useI18nStore.setState({ languages: cached.languages });
  }
}

export async function initI18n(): Promise<void> {
  await listen('locales-synced', () => {
    void loadLocalesFromDisk();
  });
  await loadLocalesFromDisk();
  localesService
    .syncLocales()
    .then(() => loadLocalesFromDisk())
    .catch(() => {});
}

export function useAvailableLanguages(): LanguageMeta[] {
  const languages = useI18nStore((s) => s.languages);
  const runtime = useI18nStore((s) => s.runtime);

  const resolveable = languages.filter((l) => runtime[l.code] ?? BUNDLED_FALLBACK[l.code]);
  if (resolveable.length > 0) return resolveable;

  const runtimeCodes = Object.keys(runtime).filter((code) => runtime[code]);
  if (runtimeCodes.length > 0) {
    return runtimeCodes.map((code) => ({
      code,
      name: code,
      nativeName: code,
    }));
  }

  return BUNDLED_LANGUAGES;
}

export function useTranslation() {
  const { locale, setLocale } = useI18nStore();
  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => resolve(locale, key, params),
    [locale]
  );
  return {
    t,
    locale,
    setLocale,
  };
}

export function t(key: string, params?: Record<string, string | number>): string {
  const { locale } = useI18nStore.getState();
  return resolve(locale, key, params);
}
