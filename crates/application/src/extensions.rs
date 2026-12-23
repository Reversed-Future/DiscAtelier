use crate::LibraryRepository;
use crate::LibraryService;
use discatelier_contracts::{
    validate_supplement, AppError, CreateCopy, EditionContent, LinkedMusicAlbum, MusicSupplement,
};

pub trait ExtensionRepository {
    fn create_with_content(
        &mut self,
        request: &CreateCopy,
        album: Option<&MusicSupplement>,
        content: Option<&EditionContent>,
    ) -> Result<String, AppError>;
    fn supplement(&self, edition: &str) -> Result<Option<MusicSupplement>, AppError>;
    fn music_albums(&self, edition: &str) -> Result<Vec<LinkedMusicAlbum>, AppError>;
    fn disc_albums(
        &self,
        edition: &str,
    ) -> Result<Vec<discatelier_contracts::DiscAlbumLink>, AppError>;
    fn save_disc_album(
        &mut self,
        edition: &str,
        revision: i64,
        disc_key: &str,
        album_id: Option<u64>,
    ) -> Result<(), AppError>;
    fn write_music_albums(
        &mut self,
        edition: &str,
        revision: i64,
        albums: &[LinkedMusicAlbum],
    ) -> Result<(), AppError>;
    fn save_supplement(
        &mut self,
        edition: &str,
        revision: i64,
        value: &MusicSupplement,
    ) -> Result<(), AppError>;
    fn assistant_load(&self) -> Result<Option<String>, AppError>;
    fn assistant_load_id(&self, id: &str) -> Result<Option<String>, AppError>;
    fn assistant_history(
        &self,
        offset: u32,
    ) -> Result<Vec<discatelier_contracts::AssistantHistoryEntry>, AppError>;
    fn assistant_save(&mut self, id: &str, payload: &str) -> Result<(), AppError>;
}
impl<R: LibraryRepository + ExtensionRepository> LibraryService<R> {
    pub fn create_game(
        &mut self,
        request: CreateCopy,
        content: EditionContent,
    ) -> Result<String, AppError> {
        crate::validate_create(&request)?;
        if request.existing_edition_id.is_some()
            || request
                .edition
                .as_ref()
                .is_none_or(|e| e.category_id != "game")
            || content.game.is_none()
            || !content.tracks.is_empty()
        {
            return Err(AppError::new("validation", "请选择游戏实体版本。"));
        }
        discatelier_contracts::validate_content(&content)?;
        self.repository
            .create_with_content(&request, None, Some(&content))
    }
    pub fn create_music(
        &mut self,
        request: CreateCopy,
        album: MusicSupplement,
    ) -> Result<String, AppError> {
        self.create_music_with_content(request, Some(album), None)
    }
    pub fn create_music_with_content(
        &mut self,
        request: CreateCopy,
        album: Option<MusicSupplement>,
        content: Option<EditionContent>,
    ) -> Result<String, AppError> {
        crate::validate_create(&request)?;
        if request.existing_edition_id.is_some()
            || request
                .edition
                .as_ref()
                .is_none_or(|edition| edition.category_id != "music")
        {
            return Err(AppError::new(
                "validation",
                "网易云资料只能用于新增音乐版本。",
            ));
        }
        if let Some(album) = &album {
            validate_supplement(album)?;
        }
        self.repository
            .create_with_content(&request, album.as_ref(), content.as_ref())
    }
    pub fn supplement(&self, edition: &str) -> Result<Option<MusicSupplement>, AppError> {
        crate::request_id(edition)?;
        self.repository.supplement(edition)
    }
    pub fn save_supplement(
        &mut self,
        edition: &str,
        revision: i64,
        value: &MusicSupplement,
    ) -> Result<(), AppError> {
        crate::request_id(edition)?;
        validate_supplement(value)?;
        if revision < 1 {
            return Err(AppError::new("validation", "版本无效。"));
        }
        self.repository.save_supplement(edition, revision, value)
    }
    pub fn assistant_load(&self) -> Result<Option<String>, AppError> {
        self.repository.assistant_load()
    }
    pub fn assistant_load_id(&self, id: &str) -> Result<Option<String>, AppError> {
        crate::request_id(id)?;
        self.repository.assistant_load_id(id)
    }
    pub fn assistant_history(
        &self,
        offset: u32,
    ) -> Result<Vec<discatelier_contracts::AssistantHistoryEntry>, AppError> {
        self.repository.assistant_history(offset)
    }
    pub fn assistant_save(&mut self, id: &str, payload: &str) -> Result<(), AppError> {
        crate::request_id(id)?;
        if payload.len() > 1024 * 1024
            || serde_json::from_str::<serde_json::Value>(payload).is_err()
        {
            return Err(AppError::new("assistant", "会话超过保存限制，请新建会话。"));
        }
        self.repository.assistant_save(id, payload)
    }
}
