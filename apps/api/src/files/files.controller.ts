import { Controller, Delete, Get, Param, Post, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { Auth } from "../common/auth.decorator";
import { FilesService, MAX_FILE_BYTES } from "./files.service";

/**
 * Admin file shelf: upload a file, get a link, list and delete what is there.
 * Downloads need a signed-in staff session: the links get pasted around, and
 * a file dropped here often holds a roster or a rider with artists' names and
 * availability, which must not be readable by whoever ends up with the URL.
 * Every download still answers as an attachment so nothing here renders on
 * this origin.
 */
@Controller("files")
export class FilesController {
  constructor(private files: FilesService) {}

  @Get()
  @Auth("admin")
  list() {
    return this.files.list();
  }

  @Post()
  @Auth("admin")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_FILE_BYTES } }))
  upload(@UploadedFile() file?: Express.Multer.File) {
    return this.files.save(file);
  }

  @Delete(":name")
  @Auth("admin")
  remove(@Param("name") name: string) {
    return this.files.remove(name);
  }

  @Get(":name")
  @Auth("promoter", "venue_manager", "admin")
  download(@Param("name") name: string, @Res() res: Response) {
    const { path, file } = this.files.resolve(name);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.download(path, file.displayName);
  }
}
