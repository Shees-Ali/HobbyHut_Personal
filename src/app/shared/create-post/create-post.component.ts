import { Location } from '@angular/common';
import { Component, OnInit, ViewChild } from '@angular/core';
import { FormBuilder, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { CoreFacade } from 'src/app/core/core.facade';
import { User } from '../../core/core.model';
import * as moment from 'moment';
import { AlertController, IonTextarea } from '@ionic/angular';
import { AlertsService } from 'src/app/alert.service';

@Component({
  selector: 'app-create-post',
  templateUrl: './create-post.component.html',
  styleUrls: ['./create-post.component.scss'],
})
export class CreatePostComponent implements OnInit {
  now = moment();
  defaultEnd = this.now.clone().add(1, 'hour');
  postForm = this.formBuilder.group({
    startDate: [moment(this.now.format(), moment.ISO_8601).format(), [Validators.required]],
    startTime: [moment(this.now.format(), moment.ISO_8601).format(), [Validators.required]],
    endTime: [this.defaultEnd.format(), [Validators.required]],
    endDate: [this.defaultEnd.format(), [Validators.required]],
    subject: ['', [Validators.required]],
    description: ['', [Validators.required]],
  });
  hobbyID = '';
  currentUser: User;
  minStartDate = moment(this.now.format(), moment.ISO_8601).format().split('T')[0];
  minEndDate = moment(this.now.format(), moment.ISO_8601).format().split('T')[0];
  editPost = {};
  pageName: string = 'Create';
  /** The hobby room. Without it Ionic hides the back arrow when this tab has no earlier page. */
  backHref = this.router.url.split(/\/(?:create|edit)-post/)[0];
  @ViewChild('myTextAreaDesc', { static: true }) private textAreaDesc: IonTextarea;
  @ViewChild('myTextAreaSub', { static: true }) private textAreaSub: IonTextarea;
  constructor(
    private formBuilder: FormBuilder,
    private route: ActivatedRoute,
    private coreFacade: CoreFacade,
    private location: Location,
    private router: Router,
    private alertService: AlertsService
  ) {
    if (this.router.url.includes('/edit-post')) {
      this.pageName = 'Edit';
      this.editPost = this.router.getCurrentNavigation().extras.state;
      this.postForm.setValue({
        startDate: this.editPost['data'].startDate,
        startTime: this.editPost['data'].startTime,
        endTime: this.editPost['data'].endTime,
        endDate: this.editPost['data'].endDate,
        subject: this.editPost['data'].subject,
        description: this.editPost['data'].description,
      });
    }
    this.postForm.controls['startTime'].valueChanges.subscribe(() => this.keepEndAfterStart());
  }

  async ngOnInit() {
    this.hobbyID = this.route.snapshot.params.hobbyID;
    this.currentUser = await this.coreFacade.getCurrentUser();
  }

  ngAfterViewInit() {
    this.textAreaDesc.ionChange.subscribe(() => {
      this.textAreaDesc.autoGrow = true;
    });
    this.textAreaSub.ionChange.subscribe(() => {
      this.textAreaSub.autoGrow = true;
    });
  }

  async onPostSubmit() {
    if (this.postForm.invalid) {
      this.alertService.showAlert('Please fill all the fields', 'Fields Missing!');
      return;
    }

    const formValue = {
      ...this.postForm.value,
      subject: this.postForm.value.subject.trim(),
      description: this.postForm.value.description.trim(),
    };
    if (!formValue.subject || !formValue.description) {
      this.alertService.showAlert('Please fill all the fields', 'Fields Missing!');
      return;
    }

    const start = this.toDateTime(formValue.startDate, formValue.startTime);
    const end = this.toDateTime(formValue.endDate, formValue.endTime);
    if (!end.isAfter(start)) {
      this.alertService.showAlert('End date and time must be after the start.', 'Invalid Time');
      return;
    }

    if (!this.currentUser) {
      this.currentUser = await this.coreFacade.getCurrentUser();
    }

    if (this.pageName === 'Create') {
      const obj = {
        ...formValue,
        hobbyId: this.hobbyID,
        hobbyName: this.currentUser.hobbies.find((hobby) => hobby.hobbyID == this.hobbyID)?.name,
        createdBy: this.currentUser.uid,
        userProfile:
          this.currentUser.photos?.length > 0
            ? this.currentUser.photos[this.currentUser.photos.length - 1]
            : '',
        userSkill: this.currentUser.hobbies.find((hobby) => hobby.hobbyID == this.hobbyID)
          ?.skillLevel,
        userDisplayName: this.currentUser.displayName,
        messageCount: 0,
      };
      this.coreFacade
        .createPost(obj)
        .then((result) => {
          this.coreFacade
            .updatePostLocation(result.id)
            .catch((err) => console.error('Failed to save post location', err));
          this.location.back();
        })
        .catch((error) => this.coreFacade.feedback.error(error, 'Could not create your post.'));
    } else {
      const obj = {
        ...formValue,
        hobbyId: this.hobbyID,
        hobbyName: this.currentUser.hobbies.find((hobby) => hobby.hobbyID == this.hobbyID)?.name,
        createdBy: this.currentUser.uid,
        userProfile:
          this.currentUser.photos?.length > 0
            ? this.currentUser.photos[this.currentUser.photos.length - 1]
            : '',
        userSkill: this.currentUser.hobbies.find((hobby) => hobby.hobbyID == this.hobbyID)
          ?.skillLevel,
        userDisplayName: this.currentUser.displayName,
        // No messageCount: people may have written since this page was opened.
        chatId: this.editPost['data'].chatId,
        // Undefined without a saved location; updatePost leaves the field alone then.
        coordinates: this.currentUser['coordinates'],
      };
      this.coreFacade
        .updatePost(this.editPost['id'], obj.chatId, obj)
        .then((result) => {
          this.router.navigate([
            `/tabs/home-main/home/hobby-room/${this.editPost['data'].hobbyId}`,
          ]);
        })
        .catch((error) => this.coreFacade.feedback.error(error, 'Could not save your post.'));
    }
  }
  private toDateTime(date: string, time: string) {
    return moment(
      `${moment(date).format('YYYY-MM-DD')} ${moment(time).format('HH:mm')}`,
      'YYYY-MM-DD HH:mm',
    );
  }

  onChangeStartDate(event) {
    const startDate = moment(this.postForm.controls['startDate'].value, moment.ISO_8601);
    const endDate = startDate.clone();
    this.minEndDate = endDate.format('YYYY-MM-DD');

    // Format the date to ISO 8601 and fix the time zone
    this.postForm.controls['endDate'].setValue(moment(endDate.format(), moment.ISO_8601).format());
    this.keepEndAfterStart();
  }

  // The end stays one hour after the start until someone picks an end themselves;
  // after that it only moves when it would no longer be after the start.
  private keepEndAfterStart() {
    const { startDate, startTime, endDate, endTime } = this.postForm.controls;
    const start = this.toDateTime(startDate.value, startTime.value);
    const chosen = this.pageName === 'Edit' || endDate.dirty || endTime.dirty;
    if (chosen && this.toDateTime(endDate.value, endTime.value).isAfter(start)) {
      return;
    }
    const end = start.clone().add(1, 'hour').format();
    endDate.setValue(end);
    endTime.setValue(end);
  }

  // onChangeTime(event, type: string) {
  //   // const startValue = this.postForm.controls['startTime'].value;
  //   // const endDate = new Date(startValue);
  //   if (type === 'startTime') {
  //     this.postForm.controls['startTime'].setValue(event.detail.value);
  //   } else if (type === 'endTime') {
  //     this.postForm.controls['endTime'].setValue(event.detail.value);
  //   }
  // }

  capitalizeFirstLetter(textarea: HTMLTextAreaElement) {
    const text = textarea.value;
    const lines = text.split('\n');
    const capitalized = lines.map((line) => line.charAt(0).toUpperCase() + line.slice(1));
    textarea.value = capitalized.join('\n');
  }
}
